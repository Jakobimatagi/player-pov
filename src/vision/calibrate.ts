/**
 * Field calibration: a planar homography from clip pixels to field yards (issue #100).
 *
 * Pure and dependency-free so it runs in a worker or a test. Field points use the play JSON space
 * from `play/coords.ts`: x runs 0–120 along the field (goal lines at 10 and 110), y runs 0–53.333
 * across it with y = 0 the right sideline. Image points are pixels in the video's own resolution
 * (`videoWidth` × `videoHeight`), origin top-left.
 */

export interface Point {
  x: number
  y: number
}

/** 3×3 matrix, row-major. */
export type Mat3 = [number, number, number, number, number, number, number, number, number]

export interface Correspondence {
  image: Point
  field: Point
}

export class CalibrationError extends Error {
  constructor(
    readonly code: 'too-few-points' | 'degenerate',
    message: string,
  ) {
    super(message)
    this.name = 'CalibrationError'
  }
}

export const MIN_POINTS = 4

const DEGENERATE =
  'These points don’t fix the field. Use two yard lines and two hashes, with no three points on one line.'

/**
 * Normalised DLT (Hartley & Zisserman, alg. 4.2). Returns H with field ≅ H · image, scaled so
 * H[8] = 1. Four points give the exact solution, more give the algebraic least-squares fit.
 * Throws when there are fewer than 4 points or when they don't pin down a homography (three of
 * four on one line, repeated points).
 */
export function calibrate(pairs: readonly Correspondence[]): Mat3 {
  if (pairs.length < MIN_POINTS) {
    throw new CalibrationError(
      'too-few-points',
      `Need at least ${MIN_POINTS} points, have ${pairs.length}.`,
    )
  }
  const imageNorm = normaliser(pairs.map((p) => p.image))
  const fieldNorm = normaliser(pairs.map((p) => p.field))
  if (!imageNorm || !fieldNorm) {
    throw new CalibrationError('degenerate', 'The points are all in the same place.')
  }

  // AᵀA accumulated row by row, so A (2n × 9) is never stored.
  const ata = new Float64Array(81)
  const row = new Float64Array(9)
  const addRow = () => {
    for (let i = 0; i < 9; i++) {
      const ri = row[i]!
      if (ri === 0) continue
      for (let j = 0; j < 9; j++) ata[i * 9 + j]! += ri * row[j]!
    }
  }
  for (const pair of pairs) {
    const a = apply(imageNorm.m, pair.image)
    const b = apply(fieldNorm.m, pair.field)
    row.set([0, 0, 0, -a.x, -a.y, -1, b.y * a.x, b.y * a.y, b.y])
    addRow()
    row.set([a.x, a.y, 1, 0, 0, 0, -b.x * a.x, -b.x * a.y, -b.x])
    addRow()
  }

  const { values, vectors } = symmetricEigen(ata, 9)
  const sorted = [...values.keys()].sort((i, j) => values[i]! - values[j]!)
  const smallest = sorted[0]!
  const second = values[sorted[1]!]!
  const largest = values[sorted[8]!]!
  // A unique solution needs a one-dimensional null space: the second-smallest eigenvalue must be
  // clearly above zero. With exactly four points and three collinear it collapses to zero.
  if (!(largest > 0) || second / largest < 1e-9) {
    throw new CalibrationError('degenerate', DEGENERATE)
  }
  const hn = Array.from({ length: 9 }, (_, i) => vectors[i * 9 + smallest]!) as Mat3

  // H = T_field⁻¹ · Ĥ · T_image
  const H = multiply(multiply(fieldNorm.inverse, hn), imageNorm.m)
  const scale = Math.abs(H[8]) > 1e-12 ? H[8] : frobenius(H)
  const out = H.map((v) => v / scale) as Mat3
  if (Math.abs(determinant(out)) < 1e-12) {
    throw new CalibrationError('degenerate', DEGENERATE)
  }
  return out
}

/** Map an image pixel to field yards. Returns NaN coordinates for points on the horizon line. */
export function project(H: Mat3, p: Point): Point {
  return apply(H, p)
}

/**
 * Map a point and also return the homogeneous w. For field → image with the inverse homography,
 * w ≤ 0 means the field point is behind the camera, so it must not be drawn.
 */
export function projectW(H: Mat3, p: Point): Point & { w: number } {
  const w = H[6] * p.x + H[7] * p.y + H[8]
  return {
    x: (H[0] * p.x + H[1] * p.y + H[2]) / w,
    y: (H[3] * p.x + H[4] * p.y + H[5]) / w,
    w,
  }
}

export function invert(H: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = H
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  if (Math.abs(det) < 1e-300) throw new CalibrationError('degenerate', 'Homography is singular.')
  const inv: Mat3 = [
    A,
    -(b * i - c * h),
    b * f - c * e,
    B,
    a * i - c * g,
    -(a * f - c * d),
    C,
    -(a * h - b * g),
    a * e - b * d,
  ]
  const scale = Math.abs(inv[8]) > 1e-12 ? inv[8] : det
  return inv.map((v) => v / scale) as Mat3
}

/** Distance in yards between where each tapped pixel lands and the field point it was given. */
export function residuals(H: Mat3, pairs: readonly Correspondence[]): number[] {
  return pairs.map((pair) => {
    const q = project(H, pair.image)
    return Math.hypot(q.x - pair.field.x, q.y - pair.field.y)
  })
}

export function multiply(a: Mat3, b: Mat3): Mat3 {
  const out = new Array<number>(9)
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[3 + c]! + a[r * 3 + 2]! * b[6 + c]!
    }
  }
  return out as Mat3
}

function apply(H: Mat3, p: Point): Point {
  const w = H[6] * p.x + H[7] * p.y + H[8]
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w }
}

function determinant([a, b, c, d, e, f, g, h, i]: Mat3): number {
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
}

function frobenius(H: Mat3): number {
  return Math.hypot(...H)
}

/** Similarity that moves the centroid to the origin and the mean distance to √2. */
function normaliser(points: readonly Point[]): { m: Mat3; inverse: Mat3 } | null {
  let cx = 0
  let cy = 0
  for (const p of points) {
    cx += p.x
    cy += p.y
  }
  cx /= points.length
  cy /= points.length
  let mean = 0
  for (const p of points) mean += Math.hypot(p.x - cx, p.y - cy)
  mean /= points.length
  if (!(mean > 1e-9)) return null
  const s = Math.SQRT2 / mean
  return {
    m: [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1],
    inverse: [1 / s, 0, cx, 0, 1 / s, cy, 0, 0, 1],
  }
}

/**
 * Cyclic Jacobi eigen-decomposition of a symmetric n×n matrix (row-major). `vectors` holds the
 * eigenvectors as columns. Plenty for 9×9.
 */
export function symmetricEigen(
  input: ArrayLike<number>,
  n: number,
): { values: number[]; vectors: Float64Array } {
  const a = Float64Array.from(input)
  const v = new Float64Array(n * n)
  for (let i = 0; i < n; i++) v[i * n + i] = 1

  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p * n + q]! ** 2
    if (off < 1e-30) break
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q]!
        if (Math.abs(apq) < 1e-300) continue
        const theta = (a[q * n + q]! - a[p * n + p]!) / (2 * apq)
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1))
        const c = 1 / Math.sqrt(t * t + 1)
        const s = t * c
        for (let k = 0; k < n; k++) {
          const akp = a[k * n + p]!
          const akq = a[k * n + q]!
          a[k * n + p] = c * akp - s * akq
          a[k * n + q] = s * akp + c * akq
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p * n + k]!
          const aqk = a[q * n + k]!
          a[p * n + k] = c * apk - s * aqk
          a[q * n + k] = s * apk + c * aqk
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k * n + p]!
          const vkq = v[k * n + q]!
          v[k * n + p] = c * vkp - s * vkq
          v[k * n + q] = s * vkp + c * vkq
        }
      }
    }
  }
  return { values: Array.from({ length: n }, (_, i) => a[i * n + i]!), vectors: v }
}
