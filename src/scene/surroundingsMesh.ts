import {
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  RepeatWrapping,
  SRGBColorSpace,
} from 'three'
import { FIELD_WIDTH } from '../play/coords'
import type { FieldPalette } from '../theme/palette'
import { GRASS_MEAN, GRASS_TINT } from './grass'

/**
 * A small-town high school field: a running track, aluminum bleachers on both sides, a press
 * box, light poles, a scoreboard, the school, and trees. It is no real place, and carries no
 * team or sponsor name.
 */
const PAINT = {
  track: '#93594b', // raw colour: rust running track
  lane: '#c4a79c', // raw colour: track lane lines
  dirt: '#7f9a63', // raw colour: rough grass past the track
  far: '#6f8d62', // raw colour: rough grass at the tree line
  plank: '#a9afb6', // raw colour: aluminum bleacher seats
  riser: '#4b525b', // raw colour: shade under the seats
  frame: '#6d757e', // raw colour: bleacher frame and rails
  box: '#c9c4b6', // raw colour: press box walls
  glass: '#2c3a47', // raw colour: press box and school windows
  roof: '#4a4f57', // raw colour: flat roofs
  pole: '#7c848c', // raw colour: light poles
  lamp: '#eef1f2', // raw colour: lamp faces
  brick: '#8d5c49', // raw colour: school walls
  bench: '#b9bec4', // raw colour: team benches
  pylon: '#f0672a', // raw colour: end zone pylons
  board: '#1f262e', // raw colour: scoreboard back
  zenith: '#5c97d6', // raw colour: sky overhead, above the theme's horizon colour
  ridge: '#8ea6b8', // raw colour: hills in the haze
}
// raw colour: shirts and jackets in the stands
const SHIRTS = '#33415c #7a2a35 #d5d7da #59636f #3f5a4a #22262c #8b7a5a #a9b0b8'.split(' ')
// raw colour: faces in the stands
const FACES = '#d7a37a #b07a52 #8a5a3a #5b3a26'.split(' ')
// raw colour: hair and caps in the stands
const HAIR = '#2a211c #5a4030 #8a6a45 #1b1b1e #33415c'.split(' ')
// raw colour: legs in the stands
const LEGS = '#2f3a4d #3d4148 #59514a'.split(' ')

/** A steady random stream, so the town is the same on every visit. */
function stream(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

type P3 = readonly [number, number, number]

interface Shapes {
  positions: number[]
  colors: number[]
}

/** Corners go round counter-clockwise as seen from the side that shows. */
function quad(into: Shapes, a: P3, b: P3, c: P3, d: P3, color: Color, shade = 1, top = shade) {
  const push = (p: P3, s: number) => {
    into.positions.push(p[0], p[1], p[2])
    into.colors.push(color.r * s, color.g * s, color.b * s)
  }
  push(a, shade)
  push(b, shade)
  push(c, top)
  push(a, shade)
  push(c, top)
  push(d, top)
}

/** Five faces of a box: the bottom is never seen. */
function box(into: Shapes, lo: P3, hi: P3, color: Color, light = 1): void {
  const [x0, y0, z0] = lo
  const [x1, y1, z1] = hi
  quad(into, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color, 0.95 * light)
  quad(into, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color, 0.62 * light)
  quad(into, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color, 0.7 * light)
  quad(into, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color, 0.85 * light)
  quad(into, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], color, 1.1 * light)
}

/** Half the track's straight. The two bends turn about its ends, outside the end zones. */
const STRAIGHT = 46
/** Where the track starts and stops, in yards from the middle of the field. */
export const TRACK_IN = FIELD_WIDTH / 2 + 6.4
export const TRACK_OUT = TRACK_IN + 8

/** A running-track oval of radius `r`: two straights joined by half circles. */
function oval(r: number, steps: number): [number, number][] {
  const half = (cx: number, from: number) =>
    Array.from({ length: steps + 1 }, (_, i): [number, number] => {
      const a = from + (i / steps) * Math.PI
      return [cx + Math.cos(a) * r, Math.sin(a) * r]
    })
  return [...half(STRAIGHT, -Math.PI / 2), ...half(-STRAIGHT, Math.PI / 2)]
}

function ring(
  into: Shapes,
  inner: number,
  outer: number,
  y: number,
  color: Color,
  edge = color,
): void {
  const steps = 14
  const a = oval(inner, steps)
  const b = oval(outer, steps)
  a.forEach(([ax, az], i) => {
    const k = (i + 1) % a.length
    const [bx, bz] = b[i] ?? [0, 0]
    const [cx, cz] = b[k] ?? [0, 0]
    const [dx, dz] = a[k] ?? [0, 0]
    for (const [x, z, far] of [
      [ax, az, 0],
      [cx, cz, 1],
      [bx, bz, 1],
      [ax, az, 0],
      [dx, dz, 0],
      [cx, cz, 1],
    ] as const) {
      const tint = far === 1 ? edge : color
      into.positions.push(x, y, z)
      into.colors.push(tint.r, tint.g, tint.b)
    }
  })
}

interface Stand {
  /** +1 is the home side, behind the broadcast camera. -1 is the visitors' side. */
  side: 1 | -1
  rows: number
  halfLength: number
  /** How full the middle is, and the ends. */
  full: readonly [number, number]
}

export const STANDS: readonly Stand[] = [
  { side: 1, rows: 10, halfLength: 27, full: [0.72, 0.2] },
  { side: -1, rows: 6, halfLength: 15, full: [0.5, 0.12] },
]
const STAND_FROM = TRACK_OUT + 2.4
const ROW_RUN = 0.78
const ROW_RISE = 0.32
const FIRST_ROW = 0.95
const SEAT = 0.68

function bleachers(into: Shapes, stand: Stand): void {
  const plank = new Color(PAINT.plank)
  const riser = new Color(PAINT.riser)
  const frame = new Color(PAINT.frame)
  const s = stand.side
  const x = stand.halfLength
  // Corners swap ends with the side, so every face looks at the field.
  const face = (y0: number, z0: number, y1: number, z1: number, c: Color, lo: number, hi = lo) =>
    quad(
      into,
      [x * s, y0, z0 * s],
      [-x * s, y0, z0 * s],
      [-x * s, y1, z1 * s],
      [x * s, y1, z1 * s],
      c,
      lo,
      hi,
    )
  const lit = s < 0 ? 1 : 0.8
  face(-0.05, STAND_FROM, FIRST_ROW, STAND_FROM, riser, 0.7 * lit, 1.1 * lit)
  for (let r = 0; r < stand.rows; r += 1) {
    const y = FIRST_ROW + r * ROW_RISE
    const z = STAND_FROM + r * ROW_RUN
    face(y, z, y, z + ROW_RUN * 0.45, plank, 1.05 * lit)
    face(y - 0.1, z + ROW_RUN * 0.45, y - 0.1, z + ROW_RUN, frame, 0.7 * lit)
    if (r > 0) {
      face(y - ROW_RISE - 0.1, z, y - 0.07, z, riser, 0.75 * lit, 0.95 * lit)
      face(y - 0.07, z, y, z, plank, 0.85 * lit)
    }
  }
  const top = FIRST_ROW + stand.rows * ROW_RISE
  const back = STAND_FROM + stand.rows * ROW_RUN
  face(top - 0.5, back, top + 0.9, back, frame, 0.55 * lit, 0.7 * lit)
  // Front rail, with an opening for the stairs in the middle.
  for (const [from, to] of [
    [-x, -1.4],
    [1.4, x],
  ] as const) {
    const z0 = (STAND_FROM - 0.5) * s
    box(into, [from, FIRST_ROW + 0.52, z0 - 0.025], [to, FIRST_ROW + 0.58, z0 + 0.025], plank, lit)
    const posts = Math.round((to - from) / 4)
    for (let i = 0; i <= posts; i += 1) {
      const px = from + ((to - from) * i) / posts
      box(into, [px - 0.03, -0.05, z0 - 0.03], [px + 0.03, FIRST_ROW + 0.55, z0 + 0.03], frame, lit)
    }
  }
  if (s > 0) {
    const wall = new Color(PAINT.box)
    const glass = new Color(PAINT.glass)
    const z = back + 0.1
    box(into, [-8, top - 0.4, z], [8, top + 2.9, z + 3], wall, 0.95)
    box(into, [-8.4, top + 2.9, z - 0.7], [8.4, top + 3.1, z + 3.2], new Color(PAINT.roof), 1)
    for (let i = 0; i < 5; i += 1) {
      const px = -7.4 + i * 3
      quad(
        into,
        [px + 2.7, top + 1, z - 0.02],
        [px, top + 1, z - 0.02],
        [px, top + 2.5, z - 0.02],
        [px + 2.7, top + 2.5, z - 0.02],
        glass,
        0.9,
        1.5,
      )
    }
  }
}

function lightPole(into: Shapes, x: number, z: number): void {
  const pole = new Color(PAINT.pole)
  const lamp = new Color(PAINT.lamp)
  const height = 23
  box(into, [x - 0.18, -0.05, z - 0.18], [x + 0.18, height, z + 0.18], pole)
  const toField = z > 0 ? -1 : 1
  for (let row = 0; row < 3; row += 1) {
    const y = height - 2.6 + row * 1.05
    box(into, [x - 2.7, y, z - 0.12], [x + 2.7, y + 0.14, z + 0.12], pole, 0.8)
    for (let i = 0; i < 5; i += 1) {
      const lx = x - 2.5 + i * 1.05
      const front = z + toField * 0.2
      quad(
        into,
        [lx + (toField < 0 ? 0.8 : 0), y + 0.16, front],
        [lx + (toField < 0 ? 0 : 0.8), y + 0.16, front],
        [lx + (toField < 0 ? 0 : 0.8), y + 0.86, front],
        [lx + (toField < 0 ? 0.8 : 0), y + 0.86, front],
        lamp,
        0.8,
        1,
      )
    }
  }
}

function school(into: Shapes): void {
  const brick = new Color(PAINT.brick)
  const glass = new Color(PAINT.glass)
  const roof = new Color(PAINT.roof)
  // Behind the west end zone, off to the visitors' side.
  const face = -106
  box(into, [face - 22, -0.1, -62], [face, 7.5, -8], brick)
  box(into, [face - 22.3, 7.5, -62.3], [face + 0.3, 8, -7.7], roof)
  box(into, [face - 26, -0.1, -8], [face - 6, 11, 14], brick, 0.9)
  box(into, [face - 26.3, 11, -8.3], [face - 5.7, 11.5, 14.3], roof)
  for (let floor = 0; floor < 2; floor += 1) {
    for (let i = 0; i < 10; i += 1) {
      const z = -60 + i * 5.2
      const y = 1.2 + floor * 3.3
      quad(
        into,
        [face + 0.05, y, z + 3.6],
        [face + 0.05, y, z],
        [face + 0.05, y + 1.8, z],
        [face + 0.05, y + 1.8, z + 3.6],
        glass,
        0.9,
        1.4,
      )
    }
  }
}

const FAR = 175

/** Everything with a plain painted surface, in one mesh. */
export function buildGrounds(palette: FieldPalette): BufferGeometry {
  const into: Shapes = { positions: [], colors: [] }
  const [r, g, b] = GRASS_TINT
  const turf = new Color(palette.turfStripe)
    .multiply(new Color(r, g, b))
    .multiplyScalar(GRASS_MEAN * 0.94)
  const track = new Color(PAINT.track)
  const lane = new Color(PAINT.lane)
  const dirt = new Color(PAINT.dirt)

  ring(into, 0, TRACK_IN, -0.05, turf)
  // Lanes and their lines sit side by side at one height, so nothing flickers from far away.
  const lanes = 5
  const line = 0.14
  const width = (TRACK_OUT - TRACK_IN - line) / lanes
  for (let i = 0; i <= lanes; i += 1) {
    const at = TRACK_IN + i * width
    ring(into, at, at + line, -0.05, lane)
    if (i < lanes) ring(into, at + line, at + width, -0.05, track)
  }
  ring(into, TRACK_OUT, TRACK_OUT + 40, -0.05, dirt)
  ring(into, TRACK_OUT + 40, FAR, -0.05, dirt, new Color(PAINT.far))

  for (const stand of STANDS) bleachers(into, stand)
  for (const x of [-34, 34]) {
    lightPole(into, x, STAND_FROM + 12)
    lightPole(into, x, -(STAND_FROM + 9))
  }
  school(into)

  // Team benches, clear of the sideline, and a pylon at each corner of both end zones.
  const bench = new Color(PAINT.bench)
  const edge = FIELD_WIDTH / 2
  for (const side of [-1, 1]) {
    for (const x of [-9, 3]) {
      const z = side * (edge + 4.6)
      box(into, [x, 0.42, z - 0.2], [x + 6, 0.5, z + 0.2], bench, 0.9)
      box(
        into,
        [x, 0.72, z + side * 0.24 - 0.04],
        [x + 6, 0.98, z + side * 0.24 + 0.04],
        bench,
        0.8,
      )
      for (const leg of [0.4, 5.4]) {
        box(into, [x + leg, -0.05, z - 0.18], [x + leg + 0.1, 0.42, z + 0.18], bench, 0.5)
      }
    }
  }
  const pylon = new Color(PAINT.pylon)
  for (const x of [-60, -50, 50, 60]) {
    for (const z of [-edge, edge]) {
      box(into, [x - 0.06, 0, z - 0.06], [x + 0.06, 0.5, z + 0.06], pylon)
    }
  }
  // Scoreboard posts. Its face is in the picture sheet.
  const post = new Color(PAINT.pole)
  for (const z of [BOARD.z - 3.4, BOARD.z + 3.4]) {
    box(
      into,
      [BOARD.x + 0.1, -0.05, z - 0.15],
      [BOARD.x + 0.4, BOARD.y + BOARD.tall, z + 0.15],
      post,
    )
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(into.positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(into.colors, 3))
  return geometry
}

/** Past the east end zone, off the goalposts so it never sits behind them. */
const BOARD = { x: 88, y: 3.4, z: -17, wide: 10, tall: 4.6 }

const SHEET_W = 1024
const SHEET_H = 512
const PEOPLE = 16
const PERSON_W = SHEET_W / PEOPLE
const PERSON_H = 144

/** One sheet of cut-outs: sixteen seated people along the top, the scoreboard under them. */
export function buildSheetTexture(): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = SHEET_W
  canvas.height = SHEET_H
  const ctx = canvas.getContext('2d')
  if (ctx != null) {
    ctx.clearRect(0, 0, SHEET_W, SHEET_H)
    const random = stream(11)
    const blob = (color: string, x: number, y: number, w: number, h: number, round: number) => {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.roundRect(x - w / 2, y, w, h, round)
      ctx.fill()
    }
    for (let i = 0; i < PEOPLE; i += 1) {
      const x = (i + 0.5) * PERSON_W
      const pick = (list: readonly string[], k: number) => list[(i * k + 3) % list.length] ?? ''
      const shirt = pick(SHIRTS, 5)
      const face = pick(FACES, 3)
      const legs = pick(LEGS, 1)
      const lean = (random() - 0.5) * 5
      // Shins and knees, then the body, the arms in the lap, and the head.
      blob(legs, x - 9, 88, 13, 50, 5)
      blob(legs, x + 9, 88, 13, 50, 5)
      blob(legs, x, 80, 38, 20, 9)
      blob(shirt, x + lean * 0.4, 36, 40, 54, 13)
      ctx.globalAlpha = 0.22
      blob(PAINT.board, x + lean * 0.4 - 16, 44, 9, 42, 4)
      blob(PAINT.board, x + lean * 0.4 + 16, 44, 9, 42, 4)
      ctx.globalAlpha = 1
      blob(face, x - 6, 80, 9, 8, 4)
      blob(face, x + 6, 80, 9, 8, 4)
      blob(face, x + lean, 28, 10, 12, 3)
      blob(pick(HAIR, 7), x + lean, 5, 25, 24, 11)
      blob(face, x + lean, 11, 20, 22, 9)
      if (i % 3 === 0) blob(pick(SHIRTS, 3), x + lean, 4, 26, 11, 5)
    }
    const top = 200
    const w = 640
    const h = 294
    ctx.fillStyle = PAINT.board
    ctx.fillRect(0, top, w, h)
    ctx.strokeStyle = PAINT.plank
    ctx.lineWidth = 8
    ctx.strokeRect(6, top + 6, w - 12, h - 12)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const text = (value: string, x: number, y: number, size: number, color: string) => {
      ctx.fillStyle = color
      ctx.font = `bold ${size}px Arial, sans-serif`
      ctx.fillText(value, x, top + y)
    }
    text('HOME', 120, 60, 46, PAINT.lamp)
    text('GUEST', 520, 60, 46, PAINT.lamp)
    text('0', 120, 160, 130, PAINT.pylon)
    text('0', 520, 160, 130, PAINT.pylon)
    text('12:00', 320, 110, 84, PAINT.pylon)
    text('QTR  1', 320, 215, 46, PAINT.lamp)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}

/** People sitting in the bleachers, thinner toward the ends, and the scoreboard's face. */
export function buildCutouts(): BufferGeometry {
  const positions: number[] = []
  const colors: number[] = []
  const uvs: number[] = []
  const card = (
    a: P3,
    b: P3,
    c: P3,
    d: P3,
    [u0, u1, v0, v1]: readonly [number, number, number, number],
    shade: number,
  ) => {
    positions.push(...a, ...b, ...c, ...a, ...c, ...d)
    uvs.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1)
    for (let i = 0; i < 18; i += 1) colors.push(shade)
  }
  const random = stream(23)
  for (const stand of STANDS) {
    const s = stand.side
    const seats = Math.floor((stand.halfLength * 2) / SEAT)
    for (let row = 0; row < stand.rows; row += 1) {
      const y = FIRST_ROW + row * ROW_RISE
      const z = (STAND_FROM + row * ROW_RUN + 0.02) * s
      for (let seat = 0; seat < seats; seat += 1) {
        const x = -stand.halfLength + (seat + 0.5) * SEAT
        // Keep the stairs clear.
        if (Math.abs(x) < 1.2) continue
        const out = Math.abs(x) / stand.halfLength
        const chance = stand.full[0] + (stand.full[1] - stand.full[0]) * out ** 1.6
        // Families and friends sit together, so seats fill in little runs.
        const clump = 0.55 + 0.9 * (Math.sin(x * 1.1 + row * 2.3) > -0.2 ? 1 : 0.35)
        if (random() > chance * clump * 0.8) continue
        const who = Math.floor(random() * PEOPLE)
        const size = 0.9 + random() * 0.16
        const half = 0.33 * size
        const lo = y - 0.5
        const hi = lo + 1.48 * size
        const shade = (s < 0 ? 0.62 : 0.5) + random() * 0.14
        const pad = 1 / SHEET_W
        card(
          [x + half * s, lo, z],
          [x - half * s, lo, z],
          [x - half * s, hi, z],
          [x + half * s, hi, z],
          [who / PEOPLE + pad, (who + 1) / PEOPLE - pad, 1 - PERSON_H / SHEET_H, 1 - 1 / SHEET_H],
          shade,
        )
      }
    }
  }
  const { x, y, z, wide, tall } = BOARD
  card(
    [x, y, z - wide / 2],
    [x, y, z + wide / 2],
    [x, y + tall, z + wide / 2],
    [x, y + tall, z - wide / 2],
    [0, 640 / SHEET_W, 1 - 494 / SHEET_H, 1 - 200 / SHEET_H],
    0.9,
  )
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  return geometry
}

/** Tree tops against the sky, with hills in the haze behind them. It tiles end to end. */
export function buildTreeTexture(): CanvasTexture {
  const canvas = document.createElement('canvas')
  const w = 2048
  const h = 256
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (ctx != null) {
    ctx.clearRect(0, 0, w, h)
    const random = stream(31)
    // Whole waves only, so the two ends meet.
    const hill = (x: number) => {
      const t = (x / w) * Math.PI * 2
      return 92 + 26 * Math.sin(t * 2 + 1) + 17 * Math.sin(t * 5 + 2) + 7 * Math.sin(t * 11)
    }
    ctx.fillStyle = PAINT.ridge
    ctx.beginPath()
    ctx.moveTo(0, h)
    for (let x = 0; x <= w; x += 8) ctx.lineTo(x, h - hill(x) - 40)
    ctx.lineTo(w, h)
    ctx.fill()
    // raw colour: trees, back to front
    const greens = '#5d7a5e #4b6a4c #3c5a3e #334f37'.split(' ')
    greens.forEach((green, layer) => {
      for (let i = 0; i < 90; i += 1) {
        const x = random() * w
        const tall = (random() ** 1.5 * 62 + 46) * (1 - layer * 0.14)
        const wide = 24 + random() * 34
        const pine = random() < 0.25
        for (const ox of [-w, 0, w]) {
          if (x + ox < -80 || x + ox > w + 80) continue
          ctx.fillStyle = green
          ctx.beginPath()
          if (pine) {
            ctx.moveTo(x + ox - wide * 0.4, h)
            ctx.lineTo(x + ox, h - tall * 1.25)
            ctx.lineTo(x + ox + wide * 0.4, h)
          } else {
            for (let k = 0; k < 6; k += 1) {
              const px = x + ox + Math.sin(k * 2.4 + i) * wide * 0.45
              const py = h - tall + 14 + Math.cos(k * 1.7 + i) * 13
              ctx.moveTo(px + wide * 0.42, py)
              ctx.arc(px, py, wide * 0.42, 0, Math.PI * 2)
            }
            ctx.rect(x + ox - wide * 0.5, h - tall + 14, wide, tall)
          }
          ctx.fill()
        }
      }
    })
    ctx.fillStyle = greens[3] ?? ''
    ctx.fillRect(0, h - 22, w, 22)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.wrapS = RepeatWrapping
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}

/** The ring the trees are drawn on, seen from inside. */
export function buildTreeLine(): BufferGeometry {
  const positions: number[] = []
  const uvs: number[] = []
  const around = 40
  const at = (i: number, y: number): P3 => {
    const a = (i / around) * Math.PI * 2
    return [Math.cos(a) * (FAR + 18), y, Math.sin(a) * (FAR - 12)]
  }
  for (let i = 0; i < around; i += 1) {
    const [a, b, c, d] = [at(i + 1, -0.4), at(i, -0.4), at(i, 27), at(i + 1, 27)]
    positions.push(...a, ...b, ...c, ...a, ...c, ...d)
    const u0 = (i / around) * 3
    const u1 = ((i + 1) / around) * 3
    uvs.push(u1, 0, u0, 0, u0, 1, u1, 0, u0, 1, u1, 1)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  return geometry
}

/** A dome that runs from the theme's sky colour at the horizon to a deeper blue overhead. */
export function buildSkyDome(palette: FieldPalette): BufferGeometry {
  const horizon = new Color(palette.sky)
  const zenith = new Color(PAINT.zenith)
  const positions: number[] = []
  const colors: number[] = []
  const index: number[] = []
  const around = 20
  const heights = [-0.3, 0.02, 0.12, 0.28, 0.5, 0.75, 1]
  const color = new Color()
  heights.forEach((h, r) => {
    const flat = Math.sqrt(Math.max(0, 1 - h * h))
    color.copy(horizon).lerp(zenith, Math.min(1, Math.max(0, h * 1.5)) ** 0.8)
    for (let s = 0; s < around; s += 1) {
      const a = (s / around) * Math.PI * 2
      positions.push(Math.cos(a) * flat * 260, h * 260, Math.sin(a) * flat * 260)
      colors.push(color.r, color.g, color.b)
      if (r === 0) continue
      const next = (s + 1) % around
      const lo = (r - 1) * around
      const hi = r * around
      index.push(lo + s, lo + next, hi + next, lo + s, hi + next, hi + s)
    }
  })
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.setIndex(index)
  return geometry
}
