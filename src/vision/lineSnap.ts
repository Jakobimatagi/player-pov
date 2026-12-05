/**
 * Line-based calibration (issue #106): find the painted lines near a point and use them.
 *
 * - `snapToPaint` moves a rough point onto the nearest yard line and, when hash ticks are in
 *   view, onto the hash row too (yard line × hash is where calibration taps go). Hash ticks run
 *   parallel to the yard lines, so the hash row is fitted through the ticks' centres.
 * - `proposeCalibration` takes a calibration from a nearby frame or the previous clip (same press
 *   box, small pan or zoom), predicts where yard line × hash crossings fall in this frame, snaps
 *   each onto the paint and solves again. The coach only confirms. Running it frame to frame
 *   follows small pans.
 * - Yard lines repeat every 5 yards, so a pan of more than about 2.5 yards between the two
 *   frames snaps every crossing to the neighbouring line and the fit is 5 yards off while still
 *   fitting the paint perfectly. Reading the painted numbers would settle it; until then the coach
 *   sees the grid and fixes it with `shiftCalibration` (one tap, not four).
 *
 * Works on raw RGBA pixels (`ImageData`-shaped), so it runs in a worker or a test. Pure.
 */
import type { FieldConfig } from '../field/fieldConfig'
import {
  calibrate,
  invert,
  multiply,
  projectW,
  residuals,
  type Correspondence,
  type Mat3,
  type Point,
} from './calibrate'
import { GOAL_LEFT, GOAL_RIGHT } from './fieldGrid'

export interface Pixels {
  width: number
  height: number
  /** RGBA, row-major, like `ImageData.data`. */
  data: ArrayLike<number>
}

export interface SnapOptions {
  /** Half-size of the search window, px. Default 26 (hash ticks are a yard either side of the line). */
  radius?: number
  /** Brightness (0–255) a paint pixel must reach. Default: adaptive, see `paintMask`. */
  threshold?: number
}

export interface Snapped {
  point: Point
  /** True when the hash row was found too; false when only the yard line was. */
  onHash: boolean
}

interface Line {
  /** Unit normal and offset: n·p = rho. */
  nx: number
  ny: number
  rho: number
  votes: number
}

const brightness = (d: ArrayLike<number>, i: number) => (d[i]! + d[i + 1]! + d[i + 2]!) / 3
const saturation = (d: ArrayLike<number>, i: number) =>
  Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!)

/** Paint pixels in a window: bright and grey, well above the window's typical brightness. */
function paintMask(img: Pixels, cx: number, cy: number, r: number, threshold?: number): Point[] {
  const x0 = Math.max(0, Math.floor(cx - r))
  const x1 = Math.min(img.width - 1, Math.ceil(cx + r))
  const y0 = Math.max(0, Math.floor(cy - r))
  const y1 = Math.min(img.height - 1, Math.ceil(cy + r))
  let thr = threshold
  if (thr == null) {
    const values: number[] = []
    for (let y = y0; y <= y1; y += 2)
      for (let x = x0; x <= x1; x += 2) values.push(brightness(img.data, (y * img.width + x) * 4))
    values.sort((a, b) => a - b)
    const typical = values[Math.floor(values.length * 0.5)] ?? 0
    const bright = values[Math.floor(values.length * 0.98)] ?? 255
    thr = Math.max(typical + 40, (typical + bright) / 2)
  }
  const out: Point[] = []
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * img.width + x) * 4
      if (brightness(img.data, i) >= thr && saturation(img.data, i) < 70)
        out.push({ x: x + 0.5, y: y + 0.5 })
    }
  }
  return out
}

/** Strongest straight line through `points` (coarse Hough, then a least-squares refit). */
function strongestLine(points: readonly Point[], cx: number, cy: number, r: number): Line | null {
  if (points.length < 6) return null
  const ANGLES = 90
  const RHO_STEP = 1
  const bins = Math.ceil((2 * r * Math.SQRT2) / RHO_STEP) + 2
  const acc = new Int32Array(ANGLES * bins)
  const cos = Array.from({ length: ANGLES }, (_, a) => Math.cos((a * Math.PI) / ANGLES))
  const sin = Array.from({ length: ANGLES }, (_, a) => Math.sin((a * Math.PI) / ANGLES))
  for (const p of points) {
    const x = p.x - cx
    const y = p.y - cy
    for (let a = 0; a < ANGLES; a++) {
      const rho = x * cos[a]! + y * sin[a]!
      const b = Math.round(rho / RHO_STEP + bins / 2)
      if (b >= 0 && b < bins) acc[a * bins + b]!++
    }
  }
  let best = -1
  let votes = 0
  for (let k = 0; k < acc.length; k++) {
    if (acc[k]! > votes) {
      votes = acc[k]!
      best = k
    }
  }
  if (best < 0 || votes < 6) return null
  const a = Math.floor(best / bins)
  const rho = ((best % bins) - bins / 2) * RHO_STEP
  const nx = cos[a]!
  const ny = sin[a]!
  // Refit to the pixels within 1.5 px of the coarse line (principal axis).
  const near = points.filter((p) => Math.abs((p.x - cx) * nx + (p.y - cy) * ny - rho) <= 1.5)
  if (near.length < 6) return null
  let mx = 0
  let my = 0
  for (const p of near) {
    mx += p.x
    my += p.y
  }
  mx /= near.length
  my /= near.length
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (const p of near) {
    sxx += (p.x - mx) ** 2
    syy += (p.y - my) ** 2
    sxy += (p.x - mx) * (p.y - my)
  }
  // Direction = main eigenvector; normal is perpendicular to it.
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy)
  const fnx = -Math.sin(theta)
  const fny = Math.cos(theta)
  return { nx: fnx, ny: fny, rho: fnx * mx + fny * my, votes: near.length }
}

function intersect(a: Line, b: Line): Point | null {
  const det = a.nx * b.ny - a.ny * b.nx
  if (Math.abs(det) < 0.2) return null
  return { x: (a.rho * b.ny - a.ny * b.rho) / det, y: (a.nx * b.rho - a.rho * b.nx) / det }
}

/** Connected blobs (4-neighbour) of a pixel set, as centroids with their size. */
function blobs(points: readonly Point[]): { c: Point; n: number }[] {
  const key = (p: Point) => `${Math.floor(p.x)},${Math.floor(p.y)}`
  const left = new Map(points.map((p) => [key(p), p]))
  const out: { c: Point; n: number }[] = []
  for (const [k0, p0] of left) {
    left.delete(k0)
    const stack = [p0]
    let sx = 0
    let sy = 0
    let n = 0
    while (stack.length) {
      const p = stack.pop()!
      sx += p.x
      sy += p.y
      n++
      const fx = Math.floor(p.x)
      const fy = Math.floor(p.y)
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const k = `${fx + dx},${fy + dy}`
        const q = left.get(k)
        if (q) {
          left.delete(k)
          stack.push(q)
        }
      }
    }
    out.push({ c: { x: sx / n, y: sy / n }, n })
  }
  return out
}

/**
 * Move `near` onto the painted yard line × hash crossing around it. Null when no yard line is
 * found within `radius`.
 */
export function snapToPaint(img: Pixels, near: Point, opts: SnapOptions = {}): Snapped | null {
  const r = opts.radius ?? 26
  const paint = paintMask(img, near.x, near.y, r, opts.threshold)
  const yard = strongestLine(paint, near.x, near.y, r)
  if (yard == null) return null
  const dist = (p: Point) => p.x * yard.nx + p.y * yard.ny - yard.rho
  // Foot of the perpendicular from `near` onto the yard line.
  const onLine = { x: near.x - dist(near) * yard.nx, y: near.y - dist(near) * yard.ny }
  // The line's own half-width here (it is wider near the camera), so its edges aren't taken for
  // ticks: the 90th percentile of distance among pixels hugging it.
  const hugging = paint
    .map((p) => Math.abs(dist(p)))
    .filter((d) => d < 6)
    .sort((x, y) => x - y)
  const halfWidth = hugging[Math.floor(hugging.length * 0.9)] ?? 1.5
  // Hash ticks: paint clearly off the yard line, in small blobs on both sides of it.
  const ticks = blobs(paint.filter((p) => Math.abs(dist(p)) > halfWidth + 2)).filter(
    (b) => b.n >= 2,
  )
  const leftTicks = ticks.filter((b) => dist(b.c) < 0)
  const rightTicks = ticks.filter((b) => dist(b.c) > 0)
  if (leftTicks.length === 0 || rightTicks.length === 0) return { point: onLine, onHash: false }
  // The nearest tick on each side; the hash row runs through their centres.
  const closest = (list: typeof ticks) =>
    list.reduce((a, b) => (Math.abs(dist(b.c)) < Math.abs(dist(a.c)) ? b : a))
  const l = closest(leftTicks).c
  const rt = closest(rightTicks).c
  const dx = rt.x - l.x
  const dy = rt.y - l.y
  const len = Math.hypot(dx, dy)
  if (len < 1) return { point: onLine, onHash: false }
  const row: Line = { nx: -dy / len, ny: dx / len, rho: (-dy * l.x + dx * l.y) / len, votes: 2 }
  const hit = intersect(yard, row)
  if (hit == null || Math.hypot(hit.x - onLine.x, hit.y - onLine.y) > r) {
    return { point: onLine, onHash: false }
  }
  return { point: hit, onHash: true }
}

export interface Proposal {
  H: Mat3
  /** The crossings that were found on the paint and used. */
  used: Correspondence[]
  /** Yards: worst residual of the fit. */
  maxResidual: number
}

/**
 * A calibration for this frame from a nearby one (`previous`, image → field): predict every
 * yard line × hash crossing in view, snap each onto the paint, solve again. Null when fewer than
 * `minPoints` crossings are found or the fit is poor.
 */
export function proposeCalibration(
  img: Pixels,
  previous: Mat3,
  cfg: FieldConfig,
  options: {
    minPoints?: number
    maxResidual?: number
    radius?: number
    margin?: number
    rounds?: number
  } = {},
): Proposal | null {
  const minPoints = options.minPoints ?? 4
  const maxResidual = options.maxResidual ?? 0.5
  let guess = previous
  let best: Proposal | null = null
  // Each round predicts every crossing from the current guess, snaps it, and fits robustly; the
  // better guess then reaches crossings the first one predicted too far off (zoom, pan).
  for (let round = 0; round < (options.rounds ?? 3); round++) {
    const pairs = snapCrossings(img, guess, cfg, options.radius ?? 26, options.margin ?? 20)
    const fit = robustFit(pairs, minPoints, maxResidual)
    if (fit == null) break
    if (best != null && fit.used.length <= best.used.length) {
      best = fit.maxResidual < best.maxResidual ? fit : best
      break
    }
    best = fit
    guess = fit.H
  }
  return best
}

function snapCrossings(
  img: Pixels,
  imageToField: Mat3,
  cfg: FieldConfig,
  radius: number,
  margin: number,
): Correspondence[] {
  let toImage: Mat3
  try {
    toImage = invert(imageToField)
  } catch {
    return []
  }
  const pairs: Correspondence[] = []
  for (let x = GOAL_LEFT; x <= GOAL_RIGHT; x += 5) {
    for (const y of cfg.hashY) {
      const q = projectW(toImage, { x, y })
      if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) continue
      if (q.x < margin || q.y < margin || q.x > img.width - margin || q.y > img.height - margin)
        continue
      const snapped = snapToPaint(img, q, { radius })
      if (snapped?.onHash) pairs.push({ image: snapped.point, field: { x, y } })
    }
  }
  return pairs
}

/** RANSAC over 4-point fits, then a refit on the inliers. Deterministic. */
function robustFit(
  pairs: readonly Correspondence[],
  minPoints: number,
  maxResidual: number,
): Proposal | null {
  if (pairs.length < minPoints) return null
  let seed = 0x9e3779b9
  const rand = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x297a2d39) >>> 0
    return seed / 2 ** 32
  }
  let inliers: Correspondence[] = []
  const tries = Math.min(300, pairs.length ** 3)
  for (let k = 0; k < tries; k++) {
    const pick = new Set<number>()
    while (pick.size < 4) pick.add(Math.floor(rand() * pairs.length))
    let H: Mat3
    try {
      H = calibrate([...pick].map((i) => pairs[i]!))
    } catch {
      continue
    }
    const errs = residuals(H, pairs)
    const ins = pairs.filter((_, i) => errs[i]! <= maxResidual)
    if (ins.length > inliers.length) inliers = ins
    if (inliers.length === pairs.length) break
  }
  if (inliers.length < minPoints) return null
  try {
    const H = calibrate(inliers)
    const errs = residuals(H, inliers)
    const worst = Math.max(...errs)
    if (worst > maxResidual) return null
    return { H, used: inliers, maxResidual: worst }
  } catch {
    return null
  }
}

/** Relabel a calibration by whole yards along the field (+ moves it toward x = 120). */
export function shiftCalibration(H: Mat3, yards: number): Mat3 {
  const T: Mat3 = [1, 0, yards, 0, 1, 0, 0, 0, 1]
  const out = multiply(T, H)
  const scale = Math.abs(out[8]) > 1e-12 ? out[8] : 1
  return out.map((v) => v / scale) as Mat3
}
