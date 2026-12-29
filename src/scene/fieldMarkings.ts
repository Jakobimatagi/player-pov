import { BufferGeometry, Color, Float32BufferAttribute } from 'three'
import { FIELD_CENTER_Y, FIELD_LENGTH, FIELD_WIDTH } from '../play/coords'
import type { FieldConfig } from '../field/fieldConfig'
import { GRASS_TILE } from './grass'
import { FALLBACK_PALETTE, type FieldPalette } from '../theme/palette'

type Rgb = readonly [number, number, number]

/** A theme colour (sRGB) as the linear values a vertex colour attribute holds. */
function linear(css: string): Rgb {
  const color = new Color(css)
  return [color.r, color.g, color.b]
}

const YARD_LINE_W = 4 / 36
const BOUNDARY_W = 6 / 36
const MARK_Y = 0.03

const DIGIT_ON: Record<string, string> = {
  '0': 'abcefg',
  '1': 'cf',
  '2': 'acdeg',
  '3': 'acdfg',
  '4': 'bcdf',
  '5': 'abdfg',
  '6': 'abdefg',
  '7': 'acf',
  '8': 'abcdefg',
  '9': 'abcdfg',
}

interface MeshBuffers {
  positions: number[]
  colors: number[]
}

function world(x: number, y: number, height: number): [number, number, number] {
  return [x - FIELD_LENGTH / 2, height, -(y - FIELD_CENTER_Y)]
}

function pushTri(
  buf: MeshBuffers,
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  color: Rgb,
): void {
  buf.positions.push(...a, ...b, ...c)
  buf.colors.push(...color, ...color, ...color)
}

function pushQuadYards(
  buf: MeshBuffers,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: Rgb,
  height = MARK_Y,
): void {
  const a = world(x0, y0, height)
  const b = world(x1, y0, height)
  const c = world(x1, y1, height)
  const d = world(x0, y1, height)
  pushTri(buf, a, b, c, color)
  pushTri(buf, a, c, d, color)
}

function pushBox(
  buf: MeshBuffers,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  color: Rgb,
): void {
  const quads: [number, number, number][][] = [
    [
      [x0, y0, z1],
      [x1, y0, z1],
      [x1, y1, z1],
      [x0, y1, z1],
    ],
    [
      [x1, y0, z0],
      [x0, y0, z0],
      [x0, y1, z0],
      [x1, y1, z0],
    ],
    [
      [x0, y1, z0],
      [x1, y1, z0],
      [x1, y1, z1],
      [x0, y1, z1],
    ],
    [
      [x0, y0, z1],
      [x0, y0, z0],
      [x1, y0, z0],
      [x1, y0, z1],
    ],
    [
      [x1, y0, z0],
      [x1, y0, z1],
      [x1, y1, z1],
      [x1, y1, z0],
    ],
    [
      [x0, y0, z1],
      [x0, y1, z1],
      [x0, y1, z0],
      [x0, y0, z0],
    ],
  ]
  const shade = [0.75, 0.75, 1, 0.6, 0.85, 0.85]
  quads.forEach((quad, face) => {
    const a = quad[0]
    const b = quad[1]
    const c = quad[2]
    const d = quad[3]
    if (a == null || b == null || c == null || d == null) return
    const scale = shade[face] ?? 1
    const tint: [number, number, number] = [
      (color[0] ?? 0) * scale,
      (color[1] ?? 0) * scale,
      (color[2] ?? 0) * scale,
    ]
    pushTri(buf, a, b, c, tint)
    pushTri(buf, a, c, d, tint)
  })
}

function addDigit(
  buf: MeshBuffers,
  originX: number,
  originY: number,
  digit: string,
  up: number,
  color: Rgb,
): void {
  const width = 1.15
  const height = 2
  const t = 0.18
  const boxes: Record<string, [number, number, number, number]> = {
    a: [0, height - t, width, t],
    b: [0, height / 2, t, height / 2],
    c: [width - t, height / 2, t, height / 2],
    d: [t, height / 2 - t / 2, width - 2 * t, t],
    e: [0, 0, t, height / 2],
    f: [width - t, 0, t, height / 2],
    g: [0, 0, width, t],
  }
  const on = DIGIT_ON[digit] ?? ''
  for (const key of on) {
    const box = boxes[key]
    if (box == null) continue
    const [lx, ly, w, h] = box
    const y0 = originY + up * ly
    const y1 = originY + up * (ly + h)
    pushQuadYards(buf, originX + lx, Math.min(y0, y1), originX + lx + w, Math.max(y0, y1), color)
  }
}

function addNumber(
  buf: MeshBuffers,
  lineX: number,
  baselineY: number,
  up: number,
  color: Rgb,
): void {
  const yards = Math.round(Math.min(lineX - 10, 110 - lineX))
  const text = String(yards).padStart(2, '0')
  const width = 1.15
  const gap = 0.28
  const total = width * 2 + gap
  let x = lineX - total / 2
  for (const digit of text) {
    addDigit(buf, x, baselineY, digit, up, color)
    x += width + gap
  }
}

function addGoal(buf: MeshBuffers, goalX: number, goalpost: Rgb): void {
  const half = 7.11 / 2
  const mid = FIELD_WIDTH / 2
  const post = 0.18
  const crossH = 10 / 3
  const top = 12
  const zL = -(mid - half - FIELD_CENTER_Y)
  const zR = -(mid + half - FIELD_CENTER_Y)
  const x = goalX - FIELD_LENGTH / 2
  pushBox(buf, x - post / 2, crossH, zL - post / 2, x + post / 2, top, zL + post / 2, goalpost)
  pushBox(buf, x - post / 2, crossH, zR - post / 2, x + post / 2, top, zR + post / 2, goalpost)
  pushBox(
    buf,
    x - post / 2,
    crossH,
    Math.min(zL, zR),
    x + post / 2,
    crossH + post,
    Math.max(zL, zR),
    goalpost,
  )
  const back = goalX < 60 ? goalX - 2 : goalX + 2
  const bx = back - FIELD_LENGTH / 2
  pushBox(buf, Math.min(x, bx), 0, -post / 2, Math.max(x, bx), post, post / 2, goalpost)
  pushBox(buf, x - post / 2, 0, -post / 2, x + post / 2, crossH, post / 2, goalpost)
}

function geometry(buf: MeshBuffers): BufferGeometry {
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(buf.positions, 3))
  geo.setAttribute('color', new Float32BufferAttribute(buf.colors, 3))
  return geo
}

/** 24 mow stripes, 48 triangles, in the theme's two turf colours. */
export function buildGrass(palette: FieldPalette = FALLBACK_PALETTE.field): BufferGeometry {
  const buf: MeshBuffers = { positions: [], colors: [] }
  const turf = linear(palette.turf)
  const stripe = linear(palette.turfStripe)
  const stripes = 24
  for (let i = 0; i < stripes; i += 1) {
    const x0 = (FIELD_LENGTH * i) / stripes
    const x1 = (FIELD_LENGTH * (i + 1)) / stripes
    pushQuadYards(buf, x0, 0, x1, FIELD_WIDTH, i % 2 === 0 ? turf : stripe, 0)
  }
  const geo = geometry(buf)
  // Yards on the field, so the grass texture tiles evenly under every stripe.
  const position = geo.getAttribute('position')
  const uvs = new Float32Array(position.count * 2)
  for (let i = 0; i < position.count; i += 1) {
    uvs[i * 2] = position.getX(i) / GRASS_TILE
    uvs[i * 2 + 1] = position.getZ(i) / GRASS_TILE
  }
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  return geo
}

/** Yard lines, hashes, block numbers, boundaries, and goalposts. One merged mesh. */
export function buildFieldMarkings(
  config: FieldConfig,
  palette: FieldPalette = FALLBACK_PALETTE.field,
): BufferGeometry {
  const buf: MeshBuffers = { positions: [], colors: [] }
  const line = linear(palette.line)
  const half = YARD_LINE_W / 2
  for (let x = 10; x <= 110; x += 5) {
    pushQuadYards(buf, x - half, 0, x + half, FIELD_WIDTH, line)
  }
  pushQuadYards(buf, 0, 0, BOUNDARY_W, FIELD_WIDTH, line)
  pushQuadYards(buf, FIELD_LENGTH - BOUNDARY_W, 0, FIELD_LENGTH, FIELD_WIDTH, line)
  pushQuadYards(buf, 0, 0, FIELD_LENGTH, BOUNDARY_W, line)
  pushQuadYards(buf, 0, FIELD_WIDTH - BOUNDARY_W, FIELD_LENGTH, FIELD_WIDTH, line)

  const tick = 0.55
  for (let x = 10; x <= 110; x += 1) {
    if (x % 5 === 0) continue
    pushQuadYards(buf, x - half, 0, x + half, tick, line)
    pushQuadYards(buf, x - half, FIELD_WIDTH - tick, x + half, FIELD_WIDTH, line)
    for (const hashY of config.hashY) {
      pushQuadYards(buf, x - half, hashY - tick / 2, x + half, hashY + tick / 2, line)
    }
  }

  for (let x = 20; x <= 100; x += 10) {
    addNumber(buf, x, 5.2, 1, line)
    addNumber(buf, x, FIELD_WIDTH - 5.2, -1, line)
  }

  const goalpost = linear(palette.goalpost)
  addGoal(buf, 10, goalpost)
  addGoal(buf, 110, goalpost)
  return geometry(buf)
}

export function triangleCount(geo: BufferGeometry): number {
  const index = geo.getIndex()
  if (index != null) return index.count / 3
  return (geo.getAttribute('position').count ?? 0) / 3
}
