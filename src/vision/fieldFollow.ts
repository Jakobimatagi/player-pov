/**
 * Follow the field through camera pans, tilts and zooms: a fresh image → field homography for
 * every frame (the "estimate the drift between frames" item of #100, needed by #102).
 *
 * The coach's snap calibration seeds it. Each frame after that:
 *
 * 1. Predict this frame's homography from the last two (a camera turning on its tripod moves the
 *    image by a homography, and pans are smooth, so constant velocity in homography space is a
 *    good guess).
 * 2. Look for the paint where the prediction says it should be: a short search across every
 *    yard line and sideline, sampled about once a yard, for a narrow bright ridge between darker
 *    turf; and a small window around every hash tick for its blob. Each hit is a measurement:
 *    "this pixel is on x = 35", or "this pixel is the tick at (36, hash)".
 * 3. Solve for the homography that puts the hits on their lines, weighted in pixels, with a
 *    robust (Huber, then Tukey) loss so players, numbers and jerseys that look like paint don't
 *    pull it, and a weak prior toward the prediction so a frame with little paint in view can't
 *    run away. Then search again from the new fit with a tighter window, and solve once more.
 *
 * Yard lines repeat every 5 yards, so a frame-to-frame jump of more than about half a line
 * spacing would lock onto the neighbouring line. Running on every decoded frame (10–30 fps)
 * keeps the jump to a few pixels, and the hash ticks (one per yard) tie the fit down between
 * lines.
 *
 * Pure: raw RGBA pixels in, matrices out, so it runs in a worker or a test. No OpenCV.
 */
import { FIELD_LENGTH, FIELD_WIDTH } from '../play/coords'
import type { FieldConfig } from '../field/fieldConfig'
import { invert, multiply, projectW, type Mat3, type Point } from './calibrate'
import { GOAL_LEFT, GOAL_RIGHT } from './fieldGrid'
import type { Pixels } from './lineSnap'

export interface FollowOptions {
  cfg: FieldConfig
  /** Half-length of the search across a line on the first pass, px. Default 14. */
  searchPx?: number
  /** Half-length on the second pass, after the first solve, px. Default 5. */
  refinePx?: number
  /** Spacing of samples along each line, yards. Default 1. */
  stepYd?: number
  /** Brightness (0–255) a ridge must clear its sides by. Default 18. */
  minContrast?: number
  /** Gauss–Newton iterations per pass. Default 6. */
  iterations?: number
  /** Std of the prior toward the predicted fit, yards. Default 1.5. */
  priorYd?: number
  /** Margin around the frame where samples are skipped, px. Default 6. */
  margin?: number
  /** Image rows above this fraction of the height are skipped (scoreboard, stands). Default 0. */
  skipTop?: number
  /** Use the velocity prediction. Default true. */
  predict?: boolean
}

export interface FieldFit {
  /** Image → field, normalised so H[8] = 1. */
  H: Mat3
  /** True when enough paint was found to trust the fit; false means H is the prediction. */
  ok: boolean
  /** Distinct yard lines and sidelines with at least 4 inlier samples. */
  lines: number
  /** Inlier hash ticks. */
  ticks: number
  /** Inlier measurements of any kind. */
  inliers: number
  /** Measurements tried. */
  found: number
  /** RMS residual of the inliers, px. */
  rmsPx: number
}

const LINE_WIDTH_YD = 4 / 36
const HASH_TICK_YD = 2 / 3

type Obs =
  | { kind: 'x'; line: number; at: Point; target: number }
  | { kind: 'y'; line: number; at: Point; target: number }
  | { kind: 'tick'; at: Point; target: Point }

// ---------------------------------------------------------------------------------------------
// Pixel access.
// ---------------------------------------------------------------------------------------------

function bright(img: Pixels, x: number, y: number): number {
  // Bilinear sample of (r+g+b)/3. Out of frame reads as black.
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  if (x0 < 0 || y0 < 0 || x0 + 1 >= img.width || y0 + 1 >= img.height) return 0
  const fx = x - x0
  const fy = y - y0
  const d = img.data
  const w = img.width
  const at = (xx: number, yy: number) => {
    const i = (yy * w + xx) * 4
    return (d[i]! + d[i + 1]! + d[i + 2]!) / 3
  }
  const a = at(x0, y0)
  const b = at(x0 + 1, y0)
  const c = at(x0, y0 + 1)
  const e = at(x0 + 1, y0 + 1)
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + e) * fx * fy
}

function sat(img: Pixels, x: number, y: number): number {
  const xi = Math.round(x)
  const yi = Math.round(y)
  if (xi < 0 || yi < 0 || xi >= img.width || yi >= img.height) return 255
  const i = (yi * img.width + xi) * 4
  const d = img.data
  return Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!)
}

// ---------------------------------------------------------------------------------------------
// Finding paint near the prediction.
// ---------------------------------------------------------------------------------------------

/**
 * Search across a line at `q` along unit normal `n` for the brightest narrow ridge. `side` is
 * how far either side the turf is read. Returns the offset along `n`, px, or null.
 */
function ridge(
  img: Pixels,
  q: Point,
  n: Point,
  range: number,
  side: number,
  minContrast: number,
): number | null {
  const steps = Math.ceil(range * 2)
  const vals = new Float64Array(2 * steps + 1)
  let best = -1
  let bestScore = minContrast
  for (let k = -steps; k <= steps; k++) {
    const s = k / 2
    const c = bright(img, q.x + n.x * s, q.y + n.y * s)
    const l = bright(img, q.x + n.x * (s - side), q.y + n.y * (s - side))
    const r = bright(img, q.x + n.x * (s + side), q.y + n.y * (s + side))
    // Both sides must be darker: a jersey or a number wider than 2·side fails on one side.
    const score = c - Math.max(l, r)
    vals[k + steps] = score
    if (score > bestScore) {
      bestScore = score
      best = k + steps
    }
  }
  if (best < 0) return null
  const s = (best - steps) / 2
  if (sat(img, q.x + n.x * s, q.y + n.y * s) > 80) return null
  // Sub-pixel: parabola through the peak and its neighbours.
  let off = 0
  if (best > 0 && best < vals.length - 1) {
    const a = vals[best - 1]!
    const b = vals[best]!
    const c = vals[best + 1]!
    const den = a - 2 * b + c
    if (den < 0) off = (0.5 * (a - c)) / den
  }
  return s + off / 2
}

/** Centroid of the paint blob nearest `q` in a small window, or null. */
function tickBlob(
  img: Pixels,
  q: Point,
  r: number,
  expectedPx: number,
  minContrast: number,
): Point | null {
  const x0 = Math.max(1, Math.floor(q.x - r))
  const x1 = Math.min(img.width - 2, Math.ceil(q.x + r))
  const y0 = Math.max(1, Math.floor(q.y - r))
  const y1 = Math.min(img.height - 2, Math.ceil(q.y + r))
  if (x1 <= x0 || y1 <= y0) return null
  const w = x1 - x0 + 1
  const h = y1 - y0 + 1
  const b = new Float64Array(w * h)
  const vals: number[] = []
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const v = bright(img, x, y)
      b[(y - y0) * w + (x - x0)] = v
      vals.push(v)
    }
  }
  vals.sort((a, c) => a - c)
  const turf = vals[Math.floor(vals.length * 0.5)]!
  const thr = turf + Math.max(minContrast, 0.45 * (vals[vals.length - 1]! - turf))
  const mask = new Uint8Array(w * h)
  for (let i = 0; i < mask.length; i++) {
    if (b[i]! >= thr && sat(img, x0 + (i % w), y0 + Math.floor(i / w)) < 80) mask[i] = 1
  }
  // Connected blobs; keep the one whose centroid is nearest q.
  let bestD = Infinity
  let best: Point | null = null
  let bestN = 0
  const stack: number[] = []
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 1) continue
    mask[i] = 2
    stack.push(i)
    let sx = 0
    let sy = 0
    let n = 0
    let touchesEdge = false
    while (stack.length) {
      const j = stack.pop()!
      const jx = j % w
      const jy = Math.floor(j / w)
      if (jx === 0 || jy === 0 || jx === w - 1 || jy === h - 1) touchesEdge = true
      sx += jx
      sy += jy
      n++
      const visit = (k: number) => {
        if (mask[k] !== 1) return
        mask[k] = 2
        stack.push(k)
      }
      if (jx > 0) visit(j - 1)
      if (jx < w - 1) visit(j + 1)
      if (jy > 0) visit(j - w)
      if (jy < h - 1) visit(j + w)
    }
    // A tick is small: a blob that runs off the window, or is far bigger than a tick should be,
    // is a yard line, a number or a jersey.
    if (touchesEdge || n < 2 || n > Math.max(12, expectedPx * 4)) continue
    const c = { x: x0 + sx / n + 0.5, y: y0 + sy / n + 0.5 }
    const d = Math.hypot(c.x - q.x, c.y - q.y)
    if (d < bestD) {
      bestD = d
      best = c
      bestN = n
    }
  }
  return bestN > 0 ? best : null
}

function inFrame(img: Pixels, p: Point, margin: number, skipTop: number): boolean {
  return (
    Number.isFinite(p.x) &&
    Number.isFinite(p.y) &&
    p.x >= margin &&
    p.y >= Math.max(margin, skipTop * img.height) &&
    p.x <= img.width - 1 - margin &&
    p.y <= img.height - 1 - margin
  )
}

/** Field → image with w > 0 for points in front of the camera. */
function toImageMatrix(H: Mat3): Mat3 {
  const inv = invert(H)
  // Any on-field point should have w > 0; the middle of the field is the safest check.
  return projectW(inv, { x: 60, y: FIELD_WIDTH / 2 }).w < 0 ? (inv.map((v) => -v) as Mat3) : inv
}

function findPaint(img: Pixels, H: Mat3, o: Required<FollowOptions>, range: number): Obs[] {
  const G = toImageMatrix(H)
  const out: Obs[] = []
  const img2 = (p: Point) => projectW(G, p)
  const scan = (kind: 'x' | 'y', line: number, from: Point, to: Point) => {
    const len = Math.hypot(to.x - from.x, to.y - from.y)
    const n = Math.max(1, Math.round(len / o.stepYd))
    const ux = (to.x - from.x) / len
    const uy = (to.y - from.y) / len
    for (let i = 0; i <= n; i++) {
      const f = { x: from.x + ((to.x - from.x) * i) / n, y: from.y + ((to.y - from.y) * i) / n }
      const q = img2(f)
      if (q.w <= 0 || !inFrame(img, q, o.margin, o.skipTop)) continue
      // Image direction of the line here, and pixels per yard across it.
      const along = img2({ x: f.x + ux * 0.5, y: f.y + uy * 0.5 })
      const across = img2({ x: f.x - uy * 0.5, y: f.y + ux * 0.5 })
      let dx = along.x - q.x
      let dy = along.y - q.y
      const dl = Math.hypot(dx, dy)
      if (!(dl > 1e-6)) continue
      dx /= dl
      dy /= dl
      const nrm = { x: -dy, y: dx }
      const pxPerYd = 2 * Math.abs((across.x - q.x) * nrm.x + (across.y - q.y) * nrm.y)
      if (!(pxPerYd > 2)) continue // too far away to see a 4-inch line
      const widthPx = LINE_WIDTH_YD * pxPerYd
      const side = Math.max(2.5, 1.5 * widthPx + 1.5)
      const s = ridge(img, q, nrm, range, side, o.minContrast)
      if (s == null) continue
      out.push({ kind, line, at: { x: q.x + nrm.x * s, y: q.y + nrm.y * s }, target: line })
    }
  }
  for (let x = 0; x <= FIELD_LENGTH; x += 5) {
    if (x > 0 && x < GOAL_LEFT) continue
    if (x > GOAL_RIGHT && x < FIELD_LENGTH) continue
    scan('x', x, { x, y: 0.3 }, { x, y: FIELD_WIDTH - 0.3 })
  }
  scan('y', 0, { x: 0.3, y: 0 }, { x: FIELD_LENGTH - 0.3, y: 0 })
  scan('y', FIELD_WIDTH, { x: 0.3, y: FIELD_WIDTH }, { x: FIELD_LENGTH - 0.3, y: FIELD_WIDTH })

  for (let x = GOAL_LEFT + 1; x < GOAL_RIGHT; x++) {
    if ((x - GOAL_LEFT) % 5 === 0) continue
    for (const y of o.cfg.hashY) {
      const target = { x, y }
      const q = img2(target)
      if (q.w <= 0 || !inFrame(img, q, o.margin + 4, o.skipTop)) continue
      const a = img2({ x, y: y - HASH_TICK_YD / 2 })
      const b = img2({ x, y: y + HASH_TICK_YD / 2 })
      const lenPx = Math.hypot(b.x - a.x, b.y - a.y)
      if (!(lenPx > 3)) continue
      const pxPerYd = pxPerYdAlongX(G, target)
      const r = Math.min(range + lenPx / 2 + 2, 0.45 * pxPerYd)
      if (!(r > 3)) continue
      const area = lenPx * Math.max(1.5, LINE_WIDTH_YD * pxPerYd)
      const p = tickBlob(img, q, r, area, o.minContrast)
      if (p) out.push({ kind: 'tick', at: p, target })
    }
  }
  return out
}

function pxPerYdAlongX(G: Mat3, f: Point): number {
  const a = projectW(G, f)
  const b = projectW(G, { x: f.x + 1, y: f.y })
  return Math.hypot(b.x - a.x, b.y - a.y)
}

// ---------------------------------------------------------------------------------------------
// The solve.
// ---------------------------------------------------------------------------------------------

/**
 * Pixels are normalised (centred, divided by half the width) so all eight unknowns are of a
 * similar size. `hn` maps normalised pixels to yards with hn[8] = 1.
 */
interface Norm {
  cx: number
  cy: number
  s: number
}

function toNormalised(H: Mat3, n: Norm): Mat3 {
  // H · T⁻¹ where T maps pixel → normalised.
  const Tinv: Mat3 = [n.s, 0, n.cx, 0, n.s, n.cy, 0, 0, 1]
  return scale1(multiply(H, Tinv))
}

function fromNormalised(hn: Mat3, n: Norm): Mat3 {
  const T: Mat3 = [1 / n.s, 0, -n.cx / n.s, 0, 1 / n.s, -n.cy / n.s, 0, 0, 1]
  return scale1(multiply(hn, T))
}

function scale1(H: Mat3): Mat3 {
  const k = Math.abs(H[8]) > 1e-12 ? H[8] : 1
  return H.map((v) => v / k) as Mat3
}

/** Solve A x = b for a small dense system (Gaussian elimination, partial pivoting). */
function solve(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const m = Float64Array.from(A)
  const x = Float64Array.from(b)
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r * n + c]!) > Math.abs(m[p * n + c]!)) p = r
    if (Math.abs(m[p * n + c]!) < 1e-14) return null
    if (p !== c) {
      for (let k = 0; k < n; k++) {
        const t = m[c * n + k]!
        m[c * n + k] = m[p * n + k]!
        m[p * n + k] = t
      }
      const t = x[c]!
      x[c] = x[p]!
      x[p] = t
    }
    for (let r = c + 1; r < n; r++) {
      const f = m[r * n + c]! / m[c * n + c]!
      if (f === 0) continue
      for (let k = c; k < n; k++) m[r * n + k]! -= f * m[c * n + k]!
      x[r]! -= f * x[c]!
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let s = x[r]!
    for (let k = r + 1; k < n; k++) s -= m[r * n + k]! * x[k]!
    x[r] = s / m[r * n + r]!
  }
  return x
}

interface Row {
  /** Normalised pixel. */
  u: number
  v: number
  /** 0 → residual on field x, 1 → on field y. */
  axis: 0 | 1
  target: number
  /** Prior rows are never down-weighted and don't count as inliers. */
  prior: boolean
  /** Scale: weighted residual = (value − target) · k (k is 1/yd-per-px, or 1/priorYd). */
  k: number
  obs: number
}

function rowsFor(obs: readonly Obs[], n: Norm): Row[] {
  const rows: Row[] = []
  obs.forEach((ob, i) => {
    const u = (ob.at.x - n.cx) / n.s
    const v = (ob.at.y - n.cy) / n.s
    if (ob.kind === 'x') rows.push({ u, v, axis: 0, target: ob.target, prior: false, k: 0, obs: i })
    else if (ob.kind === 'y')
      rows.push({ u, v, axis: 1, target: ob.target, prior: false, k: 0, obs: i })
    else {
      rows.push({ u, v, axis: 0, target: ob.target.x, prior: false, k: 0, obs: i })
      rows.push({ u, v, axis: 1, target: ob.target.y, prior: false, k: 0, obs: i })
    }
  })
  return rows
}

function evalRow(h: Mat3, r: Row) {
  const a = h[0] * r.u + h[1] * r.v + h[2]
  const b = h[3] * r.u + h[4] * r.v + h[5]
  const w = h[6] * r.u + h[7] * r.v + 1
  const X = a / w
  const Y = b / w
  return { X, Y, w }
}

/**
 * IRLS Gauss–Newton. Residuals of observations are in pixels (yards divided by the local
 * yards-per-pixel across the line), so near and far paint count fairly.
 */
function gaussNewton(
  start: Mat3,
  rows: Row[],
  prior: Row[],
  n: Norm,
  iterations: number,
): { h: Mat3; resPx: Float64Array; weights: Float64Array } {
  let h = start
  const resPx = new Float64Array(rows.length)
  const weights = new Float64Array(rows.length).fill(1)
  for (let it = 0; it < iterations; it++) {
    const JTJ = new Float64Array(64)
    const JTr = new Float64Array(8)
    const add = (J: number[], r: number, wgt: number) => {
      for (let i = 0; i < 8; i++) {
        const ji = J[i]!
        if (ji === 0) continue
        JTr[i]! += wgt * ji * r
        for (let j = 0; j < 8; j++) JTJ[i * 8 + j]! += wgt * ji * J[j]!
      }
    }
    // Residuals and robust weights.
    rows.forEach((r, idx) => {
      const { X, Y, w } = evalRow(h, r)
      const val = r.axis === 0 ? X : Y
      // Yards per normalised unit along the gradient of this axis.
      const gx = r.axis === 0 ? (h[0] - X * h[6]) / w : (h[3] - Y * h[6]) / w
      const gy = r.axis === 0 ? (h[1] - X * h[7]) / w : (h[4] - Y * h[7]) / w
      const ydPerPx = Math.hypot(gx, gy) / n.s
      r.k = ydPerPx > 1e-9 ? 1 / ydPerPx : 0
      resPx[idx] = (val - r.target) * r.k
    })
    const absr = Array.from(resPx, Math.abs).sort((a, b) => a - b)
    const med = absr[Math.floor(absr.length / 2)] ?? 1
    // Huber for the first iterations, Tukey after; the cut adapts to the spread but never goes
    // below about a pixel and a half.
    const tukey = it >= 2
    const c = Math.max(tukey ? 3 : 1.5, (tukey ? 3 : 1.5) * 1.4826 * med)
    rows.forEach((r, idx) => {
      const e = resPx[idx]!
      const ae = Math.abs(e)
      const wgt = tukey ? (ae < c ? (1 - (e / c) ** 2) ** 2 : 0) : ae <= c ? 1 : c / ae
      weights[idx] = wgt
      if (wgt === 0) return
      const { X, Y, w } = evalRow(h, r)
      const val = r.axis === 0 ? X : Y
      const J =
        r.axis === 0
          ? [r.u, r.v, 1, 0, 0, 0, -val * r.u, -val * r.v]
          : [0, 0, 0, r.u, r.v, 1, -val * r.u, -val * r.v]
      add(
        J.map((j) => (j / w) * r.k),
        e,
        wgt,
      )
    })
    for (const r of prior) {
      const { X, Y, w } = evalRow(h, r)
      const val = r.axis === 0 ? X : Y
      const J =
        r.axis === 0
          ? [r.u, r.v, 1, 0, 0, 0, -val * r.u, -val * r.v]
          : [0, 0, 0, r.u, r.v, 1, -val * r.u, -val * r.v]
      add(
        J.map((j) => (j / w) * r.k),
        (val - r.target) * r.k,
        1,
      )
    }
    // Levenberg damping keeps a step sane when the paint is thin.
    for (let i = 0; i < 8; i++) JTJ[i * 9]! *= 1 + 1e-6
    const neg = JTr.map((v) => -v)
    const delta = solve(JTJ, neg, 8)
    if (!delta) break
    const next = h.slice() as Mat3
    for (let i = 0; i < 8; i++) next[i]! += delta[i]!
    h = next
    let step = 0
    for (let i = 0; i < 8; i++) step = Math.max(step, Math.abs(delta[i]!))
    if (step < 1e-7) break
  }
  return { h, resPx, weights }
}

function priorRows(hPred: Mat3, priorYd: number): Row[] {
  const rows: Row[] = []
  for (const u of [-0.8, 0, 0.8]) {
    for (const v of [-0.4, 0, 0.4]) {
      const { X, Y } = evalRow(hPred, { u, v, axis: 0, target: 0, prior: true, k: 0, obs: -1 })
      if (!Number.isFinite(X) || !Number.isFinite(Y)) continue
      rows.push({ u, v, axis: 0, target: X, prior: true, k: 1 / priorYd, obs: -1 })
      rows.push({ u, v, axis: 1, target: Y, prior: true, k: 1 / priorYd, obs: -1 })
    }
  }
  return rows
}

const DEFAULT_OPTIONS = {
  searchPx: 14,
  refinePx: 5,
  stepYd: 1,
  minContrast: 18,
  iterations: 6,
  priorYd: 1.5,
  margin: 6,
  skipTop: 0,
  predict: true,
}

/**
 * Re-fit the field in one frame, starting from `guess` (image → field). Pure.
 */
export function refitField(img: Pixels, guess: Mat3, options: FollowOptions): FieldFit {
  const o = { ...DEFAULT_OPTIONS, ...options } as Required<FollowOptions>
  const n: Norm = { cx: img.width / 2, cy: img.height / 2, s: img.width / 2 }
  const hPred = toNormalised(guess, n)
  const prior = priorRows(hPred, o.priorYd)
  let h = hPred
  let last: { rows: Row[]; obs: Obs[]; resPx: Float64Array; weights: Float64Array } | null = null
  for (const range of [o.searchPx, o.refinePx]) {
    let obs: Obs[]
    try {
      obs = findPaint(img, fromNormalised(h, n), o, range)
    } catch {
      break
    }
    const rows = rowsFor(obs, n)
    if (rows.length < 8) {
      last = { rows, obs, resPx: new Float64Array(0), weights: new Float64Array(0) }
      break
    }
    const r = gaussNewton(h, rows, prior, n, o.iterations)
    h = r.h
    last = { rows, obs, ...r }
  }
  const H = fromNormalised(h, n)
  if (last == null || last.weights.length === 0) {
    return {
      H: guess,
      ok: false,
      lines: 0,
      ticks: 0,
      inliers: 0,
      found: last?.obs.length ?? 0,
      rmsPx: NaN,
    }
  }
  // Count inliers by observation: every row of the observation within 2.5 px.
  const good = new Map<number, boolean>()
  last.rows.forEach((r, i) => {
    const okRow = Math.abs(last!.resPx[i]!) <= 2.5
    good.set(r.obs, (good.get(r.obs) ?? true) && okRow)
  })
  const perLine = new Map<string, number>()
  let ticks = 0
  let inliers = 0
  let sq = 0
  let nsq = 0
  last.rows.forEach((r, i) => {
    if (good.get(r.obs)) {
      sq += last!.resPx[i]! ** 2
      nsq++
    }
  })
  for (const [i, isGood] of good) {
    if (!isGood) continue
    inliers++
    const ob = last.obs[i]!
    if (ob.kind === 'tick') ticks++
    else perLine.set(`${ob.kind}${ob.line}`, (perLine.get(`${ob.kind}${ob.line}`) ?? 0) + 1)
  }
  const lines = [...perLine.values()].filter((c) => c >= 4).length
  const rmsPx = nsq ? Math.sqrt(sq / nsq) : NaN
  // Enough paint: two lines and some ticks (or a third line, or a sideline) to pin the other way.
  const ok = lines >= 2 && (ticks >= 4 || lines >= 3) && inliers >= 12 && rmsPx < 2
  return { H: ok ? H : guess, ok, lines, ticks, inliers, found: last.obs.length, rmsPx }
}

/**
 * Follow the field frame by frame from a seed calibration (the snap frame's). Feed frames in time
 * order; each `next` returns that frame's fit. Frames where too little paint shows keep the
 * prediction (`ok: false`); a run of them means the coach should re-tap.
 */
export class FieldFollower {
  private prev: Mat3
  private prevPrev: Mat3 | null = null
  private readonly o: FollowOptions

  constructor(seed: Mat3, options: FollowOptions) {
    this.prev = seed
    this.o = options
  }

  /** The prediction for the next frame. */
  predicted(): Mat3 {
    if (this.prevPrev == null || this.o.predict === false) return this.prev
    try {
      // H_t ≈ H_{t-1} · (H_{t-2}⁻¹ · H_{t-1}): the last frame-to-frame motion, again.
      return scale1(multiply(this.prev, multiply(invert(this.prevPrev), this.prev)))
    } catch {
      return this.prev
    }
  }

  next(img: Pixels): FieldFit {
    const guess = this.predicted()
    const fit = refitField(img, guess, this.o)
    if (fit.ok) {
      this.prevPrev = this.prev
      this.prev = fit.H
    } else {
      // Coast on the prediction but forget the velocity, so a lost stretch doesn't fly off.
      this.prevPrev = null
      this.prev = guess
    }
    return fit
  }
}

/** Largest distance, yards, between where two homographies put the same pixels. */
export function fitDistance(a: Mat3, b: Mat3, pixels: readonly Point[]): number {
  let worst = 0
  for (const p of pixels) {
    const qa = projectW(a, p)
    const qb = projectW(b, p)
    const d = Math.hypot(qa.x - qb.x, qa.y - qb.y)
    if (Number.isFinite(d)) worst = Math.max(worst, d)
  }
  return worst
}
