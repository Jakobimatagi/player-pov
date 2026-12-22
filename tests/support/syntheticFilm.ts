/**
 * Synthetic sideline film for testing field following and tracking without real game film.
 *
 * A pinhole camera on a press-box tripod pans, tilts and zooms to follow the ball, like a Hudl
 * Wide angle. The field has 4-inch yard lines, sidelines, hash ticks every yard and solid number
 * blocks; 22 players move on simple paths, offense in red, defense in white (white jerseys are
 * the hard case: they're the same colour as the paint). Every frame comes with its true image →
 * field homography and each player's true foot pixel, so error can be measured exactly.
 *
 * This is a stand-in, not evidence about real film: real turf, compression, motion blur, worn
 * paint and crowded line play are all harder.
 */
import { FIELD_LENGTH, FIELD_WIDTH } from '../../src/play/coords'
import type { FieldConfig } from '../../src/field/fieldConfig'
import { invert, type Mat3, type Point } from '../../src/vision/calibrate'
import type { Pixels } from '../../src/vision/lineSnap'

type V3 = [number, number, number]

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const norm = (a: V3): V3 => {
  const l = Math.hypot(...a)
  return [a[0] / l, a[1] / l, a[2] / l]
}

export interface Camera {
  /** Camera position, yards; z up. */
  at: V3
  /** Field point it looks at (z = 0). */
  look: Point
  /** Focal length, px. */
  focal: number
  width: number
  height: number
}

export function projectWorld(cam: Camera, p: V3): Point & { z: number } {
  const f = norm(sub([cam.look.x, cam.look.y, 0], cam.at))
  const r = norm(cross(f, [0, 0, 1]))
  const d = cross(f, r)
  const v = sub(p, cam.at)
  const z = dot(v, f)
  return {
    x: (cam.focal * dot(v, r)) / z + cam.width / 2,
    y: (cam.focal * dot(v, d)) / z + cam.height / 2,
    z,
  }
}

/** Field → image homography of the ground plane. */
export function fieldToImageH(cam: Camera): Mat3 {
  const f = norm(sub([cam.look.x, cam.look.y, 0], cam.at))
  const r = norm(cross(f, [0, 0, 1]))
  const d = cross(f, r)
  const k = cam.focal
  const cx = cam.width / 2
  const cy = cam.height / 2
  // rows of [r; d; f] · [e1 e2 −C]
  const M = [r, d, f].map((row) => [row[0], row[1], -dot(row, cam.at)])
  const out = [
    k * M[0]![0]! + cx * M[2]![0]!,
    k * M[0]![1]! + cx * M[2]![1]!,
    k * M[0]![2]! + cx * M[2]![2]!,
    k * M[1]![0]! + cy * M[2]![0]!,
    k * M[1]![1]! + cy * M[2]![1]!,
    k * M[1]![2]! + cy * M[2]![2]!,
    M[2]![0]!,
    M[2]![1]!,
    M[2]![2]!,
  ]
  const s = out[8]!
  return out.map((v) => v / s) as Mat3
}

export function imageToFieldH(cam: Camera): Mat3 {
  return invert(fieldToImageH(cam))
}

// ---------------------------------------------------------------------------------------------

export interface SimPlayer {
  id: string
  team: 'offense' | 'defense'
  /** Field spot at time t (seconds after the snap). */
  at: (t: number) => Point
}

export interface SimFrame {
  t: number
  img: Pixels
  /** True image → field. */
  H: Mat3
  /** True foot pixel of each player, and whether it is inside the frame. */
  feet: {
    id: string
    px: Point
    field: Point
    box: { x: number; y: number; w: number; h: number }
  }[]
}

export interface SimOptions {
  width?: number
  height?: number
  fps?: number
  seconds?: number
  cfg: FieldConfig
  /** How far the camera pans downfield over the play, yards. Default 22. */
  panYd?: number
  /** Zoom at the end relative to the start. Default 1.25. */
  zoom?: number
  /** Pixel noise std, 0–255. Default 6. */
  noise?: number
  seed?: number
}

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x297a2d39) >>> 0
    return s / 2 ** 32
  }
}

const ease = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u))

/** A trips-ish offense at the 30 going right, a two-high defense, simple routes. */
export function samplePlayers(los = 40, ballY = 26.67): SimPlayer[] {
  const out: SimPlayer[] = []
  const line = [-4, -2, 0, 2, 4]
  line.forEach((dy, i) =>
    out.push({
      id: `o:OL${i}`,
      team: 'offense',
      at: (t) => ({ x: los - 1 - Math.min(t, 1.5) * 0.8, y: ballY + dy }),
    }),
  )
  out.push({
    id: 'o:QB',
    team: 'offense',
    at: (t) => ({ x: los - 5 - Math.min(t, 1.5) * 2, y: ballY }),
  })
  out.push({
    id: 'o:RB',
    team: 'offense',
    at: (t) => ({ x: los - 6.5 + t * 2, y: ballY - 2 + t * 3 }),
  })
  const wr = [
    { y: ballY + 20, path: (t: number) => ({ x: los + t * 7, y: ballY + 20 }) },
    {
      y: ballY - 18,
      path: (t: number) => ({
        x: los + Math.min(t, 1.8) * 7,
        y: ballY - 18 + Math.max(0, t - 1.8) * 6,
      }),
    },
    { y: ballY - 12, path: (t: number) => ({ x: los + t * 5, y: ballY - 12 + t * 2 }) },
    {
      y: ballY - 7,
      path: (t: number) => ({
        x: los + Math.min(t, 1) * 5 + Math.max(0, t - 1) * 1,
        y: ballY - 7 - Math.max(0, t - 1) * 6,
      }),
    },
  ]
  wr.forEach((w, i) => out.push({ id: `o:WR${i}`, team: 'offense', at: (t) => w.path(t) }))
  const dl = [-3, -1, 1, 3]
  dl.forEach((dy, i) =>
    out.push({
      id: `d:DL${i}`,
      team: 'defense',
      at: (t) => ({ x: los + 1 - Math.min(t, 1.5) * 1.2, y: ballY + dy }),
    }),
  )
  const lb = [-5, 0, 5]
  lb.forEach((dy, i) =>
    out.push({
      id: `d:LB${i}`,
      team: 'defense',
      at: (t) => ({ x: los + 5 + t * 1.2, y: ballY + dy * (1 + t * 0.1) }),
    }),
  )
  const db = [
    (t: number) => ({ x: los + 7 + t * 6, y: ballY + 20 }),
    (t: number) => ({ x: los + 7 + t * 5.5, y: ballY - 18 + t }),
    (t: number) => ({ x: los + 13 + t * 3, y: ballY + 9 }),
    (t: number) => ({ x: los + 13 + t * 3.5, y: ballY - 9 - t }),
  ]
  db.forEach((p, i) => out.push({ id: `d:DB${i}`, team: 'defense', at: p }))
  return out
}

export function cameraAt(
  t: number,
  o: Required<Omit<SimOptions, 'cfg'>> & { los: number },
): Camera {
  const u = ease((t - 0.6) / 3.2)
  return {
    at: [o.los + 8, -45, 22],
    look: { x: o.los + 8 + o.panYd * u, y: FIELD_WIDTH / 2 + 3 * u },
    focal: o.width * 1.6 * (1 + (o.zoom - 1) * u),
    width: o.width,
    height: o.height,
  }
}

/** Render one frame. */
export function renderFrame(
  cam: Camera,
  players: readonly SimPlayer[],
  t: number,
  cfg: FieldConfig,
  noise: number,
  rand: () => number,
): SimFrame {
  const { width, height } = cam
  const data = new Uint8ClampedArray(width * height * 4)
  const H = imageToFieldH(cam)
  const half = 2 / 36 // 4-inch line, half width
  const paintAt = (X: number, Y: number): boolean => {
    if (X < -0.06 || X > FIELD_LENGTH + 0.06 || Y < -0.06 || Y > FIELD_WIDTH + 0.06) return false
    if (Math.abs(Y) < half || Math.abs(Y - FIELD_WIDTH) < half) return true
    if (Math.abs(X) < half || Math.abs(X - FIELD_LENGTH) < half) return true
    if (X >= 9.9 && X <= 110.1) {
      const m = (((X - 10) % 5) + 5) % 5
      if (m < half || 5 - m < half) return true
      const xi = Math.round(X)
      if (Math.abs(X - xi) < half && xi > 10 && xi < 110) {
        for (const hy of cfg.hashY) if (Math.abs(Y - hy) < 1 / 3) return true
      }
      // Number blocks beside every 10-yard line.
      const n = Math.round((X - 10) / 10) * 10 + 10
      if (n > 10 && n < 110) {
        const dx = X - n
        const inX = (dx > 0.6 && dx < 2.2) || (dx < -0.6 && dx > -2.2)
        if (inX && ((Y > 9 && Y < 11) || (Y > FIELD_WIDTH - 11 && Y < FIELD_WIDTH - 9))) return true
      }
    }
    return false
  }
  const SS = [
    [0.25, 0.25],
    [0.75, 0.25],
    [0.25, 0.75],
    [0.75, 0.75],
  ] as const
  for (let v = 0; v < height; v++) {
    for (let u = 0; u < width; u++) {
      let cover = 0
      let onField = 0
      let stripe = 0
      for (const [a, b] of SS) {
        const px = u + a
        const py = v + b
        const w = H[6] * px + H[7] * py + H[8]
        const X = (H[0] * px + H[1] * py + H[2]) / w
        const Y = (H[3] * px + H[4] * py + H[5]) / w
        const ground = w > 0 && X > -12 && X < FIELD_LENGTH + 12 && Y > -8 && Y < FIELD_WIDTH + 12
        if (!ground) continue
        onField++
        if (paintAt(X, Y)) cover++
        stripe += Math.floor(X / 5) % 2
      }
      const i = (v * width + u) * 4
      const nz = (rand() - 0.5) * 2 * noise
      let r: number
      let g: number
      let bl: number
      if (onField === 0) {
        // Stands: grey-blue mush.
        r = 70 + nz + 30 * rand()
        g = 72 + nz + 30 * rand()
        bl = 85 + nz + 30 * rand()
      } else {
        const s = stripe / Math.max(1, onField)
        const tr = 52 + 10 * s
        const tg = 112 + 14 * s
        const tb = 46 + 8 * s
        const c = cover / 4
        r = tr * (1 - c) + 232 * c + nz
        g = tg * (1 - c) + 236 * c + nz
        bl = tb * (1 - c) + 230 * c + nz
        if (onField < 4) {
          const k = onField / 4
          r = r * k + 80 * (1 - k)
          g = g * k + 80 * (1 - k)
          bl = bl * k + 90 * (1 - k)
        }
      }
      data[i] = r
      data[i + 1] = g
      data[i + 2] = bl
      data[i + 3] = 255
    }
  }
  // Players, far ones first so near ones draw over them.
  const feet: SimFrame['feet'] = []
  const placed = players
    .map((p) => {
      const at = p.at(t)
      const foot = projectWorld(cam, [at.x, at.y, 0])
      const head = projectWorld(cam, [at.x, at.y, 1.95])
      return { p, at, foot, head }
    })
    .sort((a, b) => a.foot.y - b.foot.y)
  for (const { p, at, foot, head } of placed) {
    const h = foot.y - head.y
    const w = h * 0.36
    const box = { x: foot.x - w / 2, y: head.y, w, h }
    feet.push({ id: p.id, px: { x: foot.x, y: foot.y }, field: at, box })
    const jersey = p.team === 'offense' ? [170, 30, 35] : [238, 238, 236]
    const pants = p.team === 'offense' ? [235, 235, 230] : [40, 45, 60]
    for (let y = Math.floor(box.y); y < Math.ceil(box.y + h); y++) {
      if (y < 0 || y >= height) continue
      const frac = (y - box.y) / h
      // Head, jersey, pants, socks.
      const c =
        frac < 0.13 ? [60, 50, 50] : frac < 0.55 ? jersey : frac < 0.85 ? pants : [30, 30, 30]
      const shrink = frac < 0.13 ? 0.45 : frac > 0.55 ? 0.8 : 1
      const x0 = Math.round(foot.x - (w * shrink) / 2)
      const x1 = Math.round(foot.x + (w * shrink) / 2)
      for (let x = x0; x < x1; x++) {
        if (x < 0 || x >= width) continue
        const i = (y * width + x) * 4
        data[i] = c[0]!
        data[i + 1] = c[1]!
        data[i + 2] = c[2]!
      }
    }
  }
  return { t, img: { width, height, data }, H, feet }
}

/** A whole synthetic play, frame by frame, from the snap. */
export function* syntheticPlay(options: SimOptions): Generator<SimFrame> {
  const o = {
    width: 960,
    height: 540,
    fps: 30,
    seconds: 4.5,
    panYd: 22,
    zoom: 1.25,
    noise: 6,
    seed: 7,
    ...options,
    los: 40,
  }
  const players = samplePlayers(o.los)
  const rand = rng(o.seed)
  const n = Math.round(o.seconds * o.fps)
  for (let k = 0; k <= n; k++) {
    const t = k / o.fps
    yield renderFrame(cameraAt(t, o), players, t, o.cfg, o.noise, rand)
  }
}

export { rng }
