import { BufferGeometry, Float32BufferAttribute } from 'three'
import { MeshBuilder, type Vec3 } from './meshBuilder'

/**
 * The view out of a helmet: a curved steel facemask, the padded brow over it, and a soft dark
 * rim. There is no visor. It is drawn in picture space, so every screen shape gets a mask
 * that frames the field: x and y run -1 to 1 across the view, `depth` is yards from the eye.
 */
interface MaskPoint {
  x: number
  y: number
  depth: number
  /** Bar thickness, as a share of the view's half-height. */
  r: number
}

const STEPS = 18

/** The middle of the picture that no bar may enter, so the mask never hides a read. */
export const CLEAR_VIEW = { x: 0.6, top: 0.5, bottom: -0.4 }

function arc(
  from: number,
  to: number,
  steps: number,
  at: (u: number, x: number) => Omit<MaskPoint, 'x'>,
): MaskPoint[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const u = i / steps
    const x = from + (to - from) * u
    return { x, ...at(u, x) }
  })
}

/** Rounds the corners off a bent bar. */
function bend(points: readonly MaskPoint[], steps: number): MaskPoint[] {
  const out: MaskPoint[] = []
  const get = (i: number) => points[Math.min(points.length - 1, Math.max(0, i))] as MaskPoint
  for (let i = 0; i < points.length - 1; i += 1) {
    const [a, b, c, d] = [get(i - 1), get(i), get(i + 1), get(i + 2)]
    for (let k = 0; k < steps; k += 1) {
      const u = k / steps
      const spline = (key: keyof MaskPoint) => {
        const m0 = (c[key] - a[key]) * 0.32
        const m1 = (d[key] - b[key]) * 0.32
        const u2 = u * u
        const u3 = u2 * u
        return (
          (2 * u3 - 3 * u2 + 1) * b[key] +
          (u3 - 2 * u2 + u) * m0 +
          (-2 * u3 + 3 * u2) * c[key] +
          (u3 - u2) * m1
        )
      }
      out.push({ x: spline('x'), y: spline('y'), depth: spline('depth'), r: spline('r') })
    }
  }
  out.push(get(points.length - 1))
  return out
}

/** Every bar of the mask, before it is fitted to a screen. */
export function maskBars(): MaskPoint[][] {
  const away = (x: number) => 0.2 - 0.075 * x * x
  const near = (x: number) => 1 + 0.85 * x * x
  const upper = arc(-1.2, 1.2, STEPS, (_, x) => ({
    y: 0.735 + 0.2 * x * x,
    depth: away(x) - 0.012,
    r: 0.021 * near(x),
  }))
  const brow = arc(-1.2, 1.2, STEPS, (_, x) => ({
    y: 0.6 + 0.23 * x * x,
    depth: away(x),
    r: 0.021 * near(x),
  }))
  const jaw = arc(-1.2, 1.2, STEPS, (_, x) => ({
    y: -0.5 - 0.27 * x * x,
    depth: away(x) + 0.012,
    r: 0.024 * near(x),
  }))
  const side = (s: -1 | 1) =>
    bend(
      [
        { x: 0.7 * s, y: 0.71, depth: 0.168, r: 0.028 },
        { x: 0.92 * s, y: 0.06, depth: 0.148, r: 0.031 },
        { x: 0.94 * s, y: -0.06, depth: 0.148, r: 0.031 },
        { x: 0.76 * s, y: -0.64, depth: 0.17, r: 0.029 },
      ],
      6,
    )
  const post = (s: -1 | 1) =>
    bend(
      [
        { x: 0.2 * s, y: -0.505, depth: 0.215, r: 0.021 },
        { x: 0.215 * s, y: -0.85, depth: 0.205, r: 0.024 },
        { x: 0.25 * s, y: -1.8, depth: 0.185, r: 0.03 },
      ],
      3,
    )
  return [upper, brow, jaw, side(-1), side(1), post(-1), post(1)]
}

/** A tall phone sees a squarer opening instead of one stretched the height of the screen. */
export function maskHeight(aspect: number): number {
  return Math.min(1, Math.max(0.62, 0.45 + aspect * 0.5))
}

function place(p: MaskPoint, aspect: number, half: number): Vec3 {
  const tall = maskHeight(aspect)
  return [p.x * p.depth * half * aspect, p.y * tall * p.depth * half, -p.depth]
}

/** `half` is tan(fov / 2). The camera looks down -Z from the origin. */
export function buildMask(aspect: number, half: number): BufferGeometry {
  const b = new MeshBuilder()
  const thick = Math.min(1, 0.3 + aspect * 0.5)
  for (const bar of maskBars()) {
    b.tube(
      bar.map((p) => ({ p: place(p, aspect, half), r: p.r * thick * p.depth * half })),
      { sides: 10, bone: 0, part: 0 },
    )
  }
  return b.build()
}

/** The padded brow and the dark rim, as flat shapes with their own softness (`aSoft`). */
export function buildLining(aspect: number, half: number): BufferGeometry {
  const positions: number[] = []
  const soft: number[] = []
  const index: number[] = []
  const tall = maskHeight(aspect)
  const add = (x: number, y: number, depth: number, a: number) => {
    positions.push(x * depth * half * aspect, y * depth * half, -depth)
    soft.push(a)
    return soft.length - 1
  }
  const strip = (rows: readonly (readonly number[])[]) => {
    for (let r = 1; r < rows.length; r += 1) {
      const a = rows[r - 1] ?? []
      const b = rows[r] ?? []
      for (let i = 1; i < a.length; i += 1) {
        const [p, q, s, t] = [a[i - 1] ?? 0, a[i] ?? 0, b[i] ?? 0, b[i - 1] ?? 0]
        index.push(p, t, s, p, s, q)
      }
    }
  }
  // Rim: clear in the middle, darker toward the corners.
  const around = 36
  const ring = (radius: number, a: number) =>
    Array.from({ length: around + 1 }, (_, i) => {
      const t = (i / around) * Math.PI * 2
      return add(Math.cos(t) * radius, Math.sin(t) * radius, 0.3, a)
    })
  strip([ring(0.95, 0), ring(1.15, 0.16), ring(1.5, 0.62)])
  // Brow pad: lower in the middle, cut away toward the temples like a real shell.
  const across = 20
  const edge = (x: number) => {
    const cut = Math.max(0, Math.abs(x) - 0.42) / 0.26
    return (0.86 + Math.min(1, cut) * 0.3) * Math.min(1, tall * 1.35)
  }
  const row = (lift: number, depth: number, a: number) =>
    Array.from({ length: across + 1 }, (_, i) => {
      const x = -1 + (i / across) * 2
      return add(x, edge(x) + lift, depth, a)
    })
  strip([row(-0.018, 0.1, 0), row(0.008, 0.1, 0.9), row(0.045, 0.1, 1), row(1, 0.1, 1)])

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('aSoft', new Float32BufferAttribute(soft, 1))
  geometry.setIndex(index)
  return geometry
}
