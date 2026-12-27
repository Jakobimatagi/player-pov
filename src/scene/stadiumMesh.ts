import {
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  RepeatWrapping,
  SRGBColorSpace,
} from 'three'
import { FIELD_LENGTH, FIELD_WIDTH } from '../play/coords'
import { GRASS_MEAN, GRASS_TINT } from './grass'
import type { FieldPalette } from '../theme/palette'

/** Colours of the made-up stadium. No real venue, team or sponsor. */
const STADIUM = {
  track: '#7d828a', // raw colour: running track, a neutral both jerseys show up against
  wall: '#39424e', // raw colour: stadium wall
  concrete: '#8f949b', // raw colour: aisles and seat risers
  rim: '#2b323b', // raw colour: top of the stands
  zenith: '#5c97d6', // raw colour: sky overhead, above the theme's horizon colour
}
// raw colour: shirts in the crowd, both sides mixed with neutrals
const SHIRTS = ['#b40c28', '#8e1a2c', '#e8e8e8', '#d9dce0', '#2b2f36', '#4a5563', '#6b7686']
// raw colour: faces in the crowd
const FACES = ['#d7a37a', '#b07a52', '#8a5a3a', '#5b3a26']

const SEATS_ACROSS = 40
const ROWS = 20
/** Yards along the stand that one copy of the texture covers. */
const TILE_LENGTH = 26

/** A steady random stream, so the crowd is the same on every visit. */
function stream(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

/** Rows of seated people, drawn once. Mipmaps blend them into a crowd at a distance. */
export function buildCrowdTexture(): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 512
  const ctx = canvas.getContext('2d')
  if (ctx != null) {
    const random = stream(7)
    const pick = (list: readonly string[]) => list[Math.floor(random() * list.length)] ?? '#888888' // raw colour: never reached
    const w = canvas.width / SEATS_ACROSS
    const h = canvas.height / ROWS
    ctx.fillStyle = STADIUM.concrete
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    for (let row = 0; row < ROWS; row += 1) {
      const y = row * h
      ctx.fillStyle = STADIUM.rim
      ctx.globalAlpha = 0.45
      ctx.fillRect(0, y + h * 0.78, canvas.width, h * 0.22)
      ctx.globalAlpha = 1
      for (let seat = 0; seat < SEATS_ACROSS; seat += 1) {
        // An aisle at each end of the tile, and a few empty seats.
        if (seat === 0 || random() < 0.07) continue
        const x = seat * w + (random() - 0.5) * w * 0.25
        const up = (random() - 0.5) * h * 0.2
        ctx.fillStyle = pick(SHIRTS)
        ctx.beginPath()
        ctx.ellipse(x + w / 2, y + h * 0.78 + up, w * 0.42, h * 0.4, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = pick(FACES)
        ctx.beginPath()
        ctx.arc(x + w / 2, y + h * 0.27 + up, w * 0.21, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}

interface Station {
  /** Yards out from the field's edge, and up. */
  out: number
  up: number
}

/** Points round the field, `out` yards from its edge, with rounded corners. */
function loop(out: number, steps: number): [number, number][] {
  const halfX = FIELD_LENGTH / 2 + out
  const halfZ = FIELD_WIDTH / 2 + out
  const r = Math.min(halfZ - 0.1, 6 + out)
  const corners: [number, number, number][] = [
    [halfX - r, halfZ - r, 0],
    [-(halfX - r), halfZ - r, Math.PI / 2],
    [-(halfX - r), -(halfZ - r), Math.PI],
    [halfX - r, -(halfZ - r), Math.PI * 1.5],
  ]
  return corners.flatMap(([x, z, from]) =>
    Array.from({ length: steps + 1 }, (_, i): [number, number] => {
      const a = from + (i / steps) * (Math.PI / 2)
      return [x + Math.cos(a) * r, z + Math.sin(a) * r]
    }),
  )
}

/** One band of the bowl between two stations, facing the field. */
function band(
  into: { positions: number[]; colors: number[]; uvs: number[] },
  from: Station,
  to: Station,
  steps: number,
  tint: readonly [number, number],
  color: Color,
  rows: number,
): void {
  const a = loop(from.out, steps)
  const b = loop(to.out, steps)
  let along = 0
  for (let i = 0; i < a.length; i += 1) {
    const next = (i + 1) % a.length
    const [ax, az] = a[i] ?? [0, 0]
    const [bx, bz] = b[i] ?? [0, 0]
    const [cx, cz] = b[next] ?? [0, 0]
    const [dx, dz] = a[next] ?? [0, 0]
    const length = Math.hypot(cx - bx, cz - bz)
    const u0 = along / TILE_LENGTH
    along += length
    const u1 = along / TILE_LENGTH
    const p = [
      [ax, from.up, az, u0, 0, tint[0]],
      [dx, from.up, dz, u1, 0, tint[0]],
      [cx, to.up, cz, u1, rows, tint[1]],
      [bx, to.up, bz, u0, rows, tint[1]],
    ]
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const [x, y, z, u, v, shade] = p[k] ?? []
      into.positions.push(x ?? 0, y ?? 0, z ?? 0)
      into.uvs.push(u ?? 0, v ?? 0)
      into.colors.push(color.r * (shade ?? 1), color.g * (shade ?? 1), color.b * (shade ?? 1))
    }
  }
}

function toGeometry(buf: { positions: number[]; colors: number[]; uvs: number[] }): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(buf.positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(buf.colors, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(buf.uvs, 2))
  return geometry
}

const CORNER = 5
/** Where the seats start, in yards from the field's edge: past the broadcast camera's view. */
export const STANDS_OUT = 13

/** The seats: two decks of crowd. */
export function buildStands(): BufferGeometry {
  const buf = { positions: [], colors: [], uvs: [] }
  // In shade, a step back from the players: a far defender must stand out from the crowd.
  const shade = new Color(0.36, 0.4, 0.48)
  band(buf, { out: STANDS_OUT, up: 1.4 }, { out: 29, up: 10 }, CORNER, [1, 0.86], shade, 0.6)
  band(buf, { out: 29, up: 13 }, { out: 45, up: 25 }, CORNER, [0.92, 0.72], shade, 0.7)
  return toGeometry(buf)
}

/** Everything plain round the field: the turf apron, the track, the walls and the rim. */
export function buildSurround(palette: FieldPalette): BufferGeometry {
  const buf = { positions: [], colors: [], uvs: [] }
  const [r, g, b] = GRASS_TINT
  const turf = new Color(palette.turfStripe).multiply(new Color(r, g, b)).multiplyScalar(GRASS_MEAN)
  const track = new Color(STADIUM.track)
  const wall = new Color(STADIUM.wall)
  const rim = new Color(STADIUM.rim)
  band(buf, { out: -8, up: -0.03 }, { out: 6, up: -0.03 }, CORNER, [0.86, 0.82], turf, 1)
  band(buf, { out: 6, up: -0.03 }, { out: STANDS_OUT, up: -0.03 }, CORNER, [0.9, 0.8], track, 1)
  band(buf, { out: STANDS_OUT, up: -0.03 }, { out: STANDS_OUT, up: 1.4 }, CORNER, [0.8, 1], wall, 1)
  band(buf, { out: 29, up: 10 }, { out: 29, up: 13 }, CORNER, [0.7, 1.1], wall, 1)
  band(buf, { out: 45, up: 25 }, { out: 45, up: 27.5 }, CORNER, [1, 1.4], rim, 1)
  return toGeometry(buf)
}

/** A dome that runs from the theme's sky colour at the horizon to a deeper blue overhead. */
export function buildSkyDome(palette: FieldPalette): BufferGeometry {
  const horizon = new Color(palette.sky)
  const zenith = new Color(STADIUM.zenith)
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
