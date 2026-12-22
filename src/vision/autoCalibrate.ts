/**
 * Fit the field to a frame with no taps: find the yard lines and the two hash rows in the
 * paint, then solve yard line × hash crossings.
 *
 * - Grass: green pixels. The field's top is the first row that is mostly grass, so the stands
 *   and a scoreboard above it are skipped.
 * - Paint: grey pixels well brighter than the grass on their row.
 * - Yard lines: a Hough transform over the paint, kept to steep lines (a sideline camera sees
 *   yard lines from upright to about 35° off it), each refitted and kept only when its paint
 *   runs down most of the field. Neighbours must be evenly spaced, give or take perspective.
 * - Hash rows: small paint blobs off the yard lines, with two lines through them found by
 *   RANSAC; the lower one is the near hash.
 *
 * Yard lines repeat every 5 yards and no number is read, so the fit is right up to a whole
 * number of 5-yard steps: the leftmost line found is called the 35. Formation, routes and play
 * type only need yards relative to the ball, so they come out right; the yard line printed on
 * the chart may not. The refit in `fieldFollow.ts` then polishes the solve.
 */

import { calibrate, residuals, type Correspondence, type Mat3, type Point } from './calibrate'
import type { FieldConfig } from '../field/fieldConfig'
import { refitField } from './fieldFollow'
import type { Pixels } from './lineSnap'

export interface AutoCalibration {
  /** Image → field yards, H[8] = 1, for the pixels given. */
  H: Mat3
  /** Yard lines used. */
  lines: number
  /** Hash ticks on the two rows. */
  ticks: number
  /** Worst residual of the crossings, yards. */
  maxResidual: number
}

/** Field x given to the leftmost yard line found (any multiple of 5 would do). */
export const FIRST_LINE_X = 35

interface Line {
  /** Unit normal and offset: n·p = rho. */
  nx: number
  ny: number
  rho: number
  /** Rows of the field the line's paint covers, as a share. */
  cover: number
  halfWidth: number
}

const bright = (d: ArrayLike<number>, i: number) => (d[i]! + d[i + 1]! + d[i + 2]!) / 3
const sat = (d: ArrayLike<number>, i: number) =>
  Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!)
const green = (d: ArrayLike<number>, i: number) =>
  d[i + 1]! > d[i]! + 6 && d[i + 1]! > d[i + 2]! + 6

/** First and last rows that are mostly grass. */
export function fieldRows(img: Pixels): { top: number; bottom: number } | null {
  const { width, height, data } = img
  let top = -1
  let bottom = -1
  for (let y = 0; y < height; y++) {
    let g = 0
    for (let x = 0; x < width; x += 4) if (green(data, (y * width + x) * 4)) g++
    if (g / Math.ceil(width / 4) > 0.45) {
      if (top < 0) top = y
      bottom = y
    }
  }
  return top < 0 || bottom - top < height * 0.25 ? null : { top, bottom }
}

export function paintPixels(img: Pixels, top: number, bottom: number): Point[] {
  const { width, data } = img
  const out: Point[] = []
  for (let y = top; y <= bottom; y++) {
    // The grass's brightness on this row.
    const values: number[] = []
    for (let x = 0; x < width; x += 3) {
      const i = (y * width + x) * 4
      if (green(data, i)) values.push(bright(data, i))
    }
    if (values.length < 8) continue
    values.sort((a, b) => a - b)
    const grass = values[Math.floor(values.length / 2)]!
    const thr = Math.min(250, grass + 45)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (bright(data, i) >= thr && sat(data, i) < 70) out.push({ x: x + 0.5, y: y + 0.5 })
    }
  }
  return out
}

/** Least-squares line through points (principal axis). */
function fitLine(points: readonly Point[]): { nx: number; ny: number; rho: number } {
  let mx = 0
  let my = 0
  for (const p of points) {
    mx += p.x
    my += p.y
  }
  mx /= points.length
  my /= points.length
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (const p of points) {
    sxx += (p.x - mx) ** 2
    syy += (p.y - my) ** 2
    sxy += (p.x - mx) * (p.y - my)
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy)
  const nx = -Math.sin(theta)
  const ny = Math.cos(theta)
  return { nx, ny, rho: nx * mx + ny * my }
}

/** x where a line crosses row y. */
const xAt = (l: { nx: number; ny: number; rho: number }, y: number) => (l.rho - l.ny * y) / l.nx

export function yardLines(
  paint: readonly Point[],
  top: number,
  bottom: number,
  width: number,
): Line[] {
  if (paint.length < 50) return []
  const step = Math.max(1, Math.floor(paint.length / 40000))
  const ANGLES = 180
  const RHO = 2
  const maxRho = Math.hypot(width, bottom + 1)
  const bins = Math.ceil((2 * maxRho) / RHO) + 1
  const acc = new Int32Array(ANGLES * bins)
  // Steep lines only: normal within 55° of horizontal.
  const angles: number[] = []
  for (let a = 0; a < ANGLES; a++) {
    const th = (a * Math.PI) / ANGLES
    if (th <= (55 * Math.PI) / 180 || th >= (125 * Math.PI) / 180) angles.push(a)
  }
  const cos = Array.from({ length: ANGLES }, (_, a) => Math.cos((a * Math.PI) / ANGLES))
  const sin = Array.from({ length: ANGLES }, (_, a) => Math.sin((a * Math.PI) / ANGLES))
  for (let k = 0; k < paint.length; k += step) {
    const p = paint[k]!
    for (const a of angles) {
      const b = Math.round((p.x * cos[a]! + p.y * sin[a]! + maxRho) / RHO)
      acc[a * bins + b]!++
    }
  }
  const rows = bottom - top + 1
  const minVotes = Math.max(20, (rows * 0.2) / step)
  const found: Line[] = []
  for (let n = 0; n < 16; n++) {
    let best = -1
    let votes = 0
    for (const a of angles) {
      for (let b = 0; b < bins; b++) {
        const v = acc[a * bins + b]!
        if (v > votes) {
          votes = v
          best = a * bins + b
        }
      }
    }
    if (best < 0 || votes < minVotes) break
    const a0 = Math.floor(best / bins)
    const b0 = best % bins
    for (let da = -6; da <= 6; da++) {
      const a = (a0 + da + ANGLES) % ANGLES
      for (let db = -5; db <= 5; db++) {
        const b = b0 + db
        if (b >= 0 && b < bins) acc[a * bins + b] = 0
      }
    }
    const nx0 = cos[a0]!
    const ny0 = sin[a0]!
    const rho0 = b0 * RHO - maxRho
    const near = paint.filter((p) => Math.abs(p.x * nx0 + p.y * ny0 - rho0) <= 2.5)
    if (near.length < 10) continue
    const l = fitLine(near)
    const onIt = paint.filter((p) => Math.abs(p.x * l.nx + p.y * l.ny - l.rho) <= 2)
    const seen = new Set(onIt.map((p) => Math.floor(p.y)))
    const ys = [...seen]
    const span = ys.length ? Math.max(...ys) - Math.min(...ys) : 0
    const cover = seen.size / rows
    if (cover < 0.3 || span < rows * 0.4) continue
    const d = onIt.map((p) => Math.abs(p.x * l.nx + p.y * l.ny - l.rho)).sort((x, y) => x - y)
    found.push({ ...l, cover, halfWidth: Math.max(1, d[Math.floor(d.length * 0.9)] ?? 1) })
  }
  return found
}

/** The longest run of lines, left to right, spaced evenly enough to be every 5 yards. */
export function evenRun(lines: readonly Line[], top: number, bottom: number): Line[] {
  const mid = (top + bottom) / 2
  const sorted = [...lines].sort((a, b) => xAt(a, mid) - xAt(b, mid))
  // Drop near-duplicates (both edges of one wide line).
  const uniq: Line[] = []
  for (const l of sorted) {
    const prev = uniq.at(-1)
    if (prev && Math.abs(xAt(l, mid) - xAt(prev, mid)) < 6) {
      if (l.cover > prev.cover) uniq[uniq.length - 1] = l
    } else uniq.push(l)
  }
  // Two neighbours must not cross on the field.
  const crosses = (a: Line, b: Line) =>
    Math.sign(xAt(b, top) - xAt(a, top)) !== Math.sign(xAt(b, bottom) - xAt(a, bottom))
  let best: Line[] = uniq.slice(0, 1)
  for (let i = 0; i < uniq.length; i++) {
    const run = [uniq[i]!]
    for (let j = i + 1; j < uniq.length; j++) {
      const a = run.at(-1)!
      const b = uniq[j]!
      if (crosses(a, b)) break
      const gap = xAt(b, mid) - xAt(a, mid)
      if (run.length >= 2) {
        const prev = xAt(a, mid) - xAt(run.at(-2)!, mid)
        const r = gap / prev
        if (r < 0.6 || r > 1.7) break
      }
      run.push(b)
    }
    if (run.length > best.length) best = run
  }
  return best
}

interface Row {
  nx: number
  ny: number
  rho: number
  ticks: Point[]
}

/** Paint as a bitmap, for asking whether a row is solid paint. */
export function paintBitmap(paint: readonly Point[], width: number, height: number): Uint8Array {
  const m = new Uint8Array(width * height)
  for (const p of paint) m[Math.floor(p.y) * width + Math.floor(p.x)] = 1
  return m
}

/** Share of the row between its end ticks that is paint (a sideline is nearly all paint). */
function solidShare(
  row: { nx: number; ny: number; rho: number },
  xs: readonly number[],
  mask: Uint8Array,
  width: number,
  height: number,
): number {
  const x0 = Math.min(...xs)
  const x1 = Math.max(...xs)
  let on = 0
  let n = 0
  for (let x = x0; x <= x1; x += 1) {
    const y = (row.rho - row.nx * x) / row.ny
    const xi = Math.floor(x)
    let hit = false
    for (let dy = -1; dy <= 1 && !hit; dy++) {
      const yi = Math.floor(y) + dy
      if (yi >= 0 && yi < height && xi >= 0 && xi < width && mask[yi * width + xi]) hit = true
    }
    if (hit) on++
    n++
  }
  return n ? on / n : 0
}

/**
 * The two rows of hash ticks. Every pair of tick centres proposes a row; a row counts when it
 * crosses a yard line, holds at least two ticks per 5 yards (they come every yard) and is not
 * solid paint (a sideline or the edge of a number). The two best that don't share ticks win.
 */
export function hashRows(
  ticks: readonly Point[],
  lines: readonly Line[],
  mask?: { bits: Uint8Array; width: number; height: number },
): Row[] {
  const candidates: Row[] = []
  for (let i = 0; i < ticks.length; i++) {
    for (let j = i + 1; j < ticks.length; j++) {
      const a = ticks[i]!
      const b = ticks[j]!
      const dx = b.x - a.x
      const dy = b.y - a.y
      const len = Math.hypot(dx, dy)
      if (len < 8 || Math.abs(dy) > Math.abs(dx) * 0.6) continue
      const nx = -dy / len
      const ny = dx / len
      const rho = nx * a.x + ny * a.y
      let count = 0
      for (const p of ticks) if (Math.abs(nx * p.x + ny * p.y - rho) <= 2) count++
      if (count >= 4) candidates.push({ nx, ny, rho, ticks: [] })
    }
  }
  const scored = candidates
    .map((c) => {
      const on = ticks.filter((p) => Math.abs(c.nx * p.x + c.ny * p.y - c.rho) <= 2)
      return { ...c, ticks: on }
    })
    .sort((a, b) => b.ticks.length - a.ticks.length)
  const rows: Row[] = []
  const used = new Set<Point>()
  for (const c of scored) {
    if (rows.length === 2) break
    const mine = c.ticks.filter((p) => !used.has(p))
    if (mine.length < 4) continue
    const xs = mine.map((p) => p.x)
    const midY = mine.reduce((s, p) => s + p.y, 0) / mine.length
    const crossed = lines.filter((l) => {
      const x = xAt(l, midY)
      return x > Math.min(...xs) && x < Math.max(...xs)
    }).length
    if (crossed < 1) continue
    if (mine.length / (crossed + 1) < 2) continue
    if (!everyYard(mine, lines)) continue
    const refit = fitLine(mine)
    if (mask && solidShare(refit, xs, mask.bits, mask.width, mask.height) > 0.55) continue
    // Not the same row again.
    if (rows.some((r) => Math.abs(rowYAt(r, midY, xs) - midY) < 4)) continue
    rows.push({ ...refit, ticks: mine })
    for (const p of mine) used.add(p)
  }
  return rows
}

/**
 * Hash ticks sit a yard apart, so between two yard lines they fall at a fifth, two fifths and
 * so on of the gap. Sideline dashes and number edges don't.
 */
function everyYard(ticks: readonly Point[], lines: readonly Line[]): boolean {
  let n = 0
  let err = 0
  for (const p of ticks) {
    const xs = lines.map((l) => xAt(l, p.y)).sort((a, b) => a - b)
    const k = xs.findIndex((x) => x > p.x)
    if (k <= 0) continue
    const f = ((p.x - xs[k - 1]!) / (xs[k]! - xs[k - 1]!)) * 5
    const r = Math.min(4, Math.max(1, Math.round(f)))
    err += Math.abs(f - r)
    n++
  }
  return n >= 3 && err / n < 0.16
}

function rowYAt(r: Row, _y: number, xs: readonly number[]): number {
  const x = xs.reduce((a, b) => a + b, 0) / xs.length
  return (r.rho - r.nx * x) / r.ny
}

/** Small paint blobs off the yard lines: hash ticks (and some noise). */
export function tickCentres(
  paint: readonly Point[],
  lines: readonly Line[],
  width: number,
): Point[] {
  const off = paint.filter((p) =>
    lines.every((l) => Math.abs(p.x * l.nx + p.y * l.ny - l.rho) > l.halfWidth + 2),
  )
  const key = (x: number, y: number) => y * width + x
  const left = new Map(off.map((p) => [key(Math.floor(p.x), Math.floor(p.y)), p]))
  const out: Point[] = []
  for (const [k0, p0] of left) {
    left.delete(k0)
    const stack = [p0]
    let sx = 0
    let sy = 0
    let n = 0
    let minY = Infinity
    let maxY = -Infinity
    let minX = Infinity
    let maxX = -Infinity
    while (stack.length) {
      const p = stack.pop()!
      sx += p.x
      sy += p.y
      n++
      minY = Math.min(minY, p.y)
      maxY = Math.max(maxY, p.y)
      minX = Math.min(minX, p.x)
      maxX = Math.max(maxX, p.x)
      const fx = Math.floor(p.x)
      const fy = Math.floor(p.y)
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const k = key(fx + dx, fy + dy)
        const q = left.get(k)
        if (q) {
          left.delete(k)
          stack.push(q)
        }
      }
    }
    // A tick is a short dash: a few pixels, not a number or a player's jersey.
    // Hash ticks run with the yard lines, so they are narrow across the screen; a stretch of
    // sideline between two yard lines is wide and flat.
    if (n >= 2 && n <= 60 && maxY - minY <= 14 && maxX - minX <= Math.max(5, (maxY - minY) * 2))
      out.push({ x: sx / n, y: sy / n })
  }
  return out
}

function crossing(l: Line, r: Row): Point | null {
  const det = l.nx * r.ny - l.ny * r.nx
  if (Math.abs(det) < 0.2) return null
  return { x: (l.rho * r.ny - l.ny * r.rho) / det, y: (l.nx * r.rho - l.rho * r.nx) / det }
}

/** Fit the field to one frame with no taps. Null when the paint doesn't pin it down. */
export function autoCalibrate(img: Pixels, cfg: FieldConfig): AutoCalibration | null {
  const field = fieldRows(img)
  if (field == null) return null
  const paint = paintPixels(img, field.top, field.bottom)
  const lines = evenRun(
    yardLines(paint, field.top, field.bottom, img.width),
    field.top,
    field.bottom,
  )
  if (lines.length < 2) return null
  const bits = paintBitmap(paint, img.width, img.height)
  const rows = hashRows(tickCentres(paint, lines, img.width), lines, {
    bits,
    width: img.width,
    height: img.height,
  })
  if (rows.length < 2) return null
  // Near (lower on screen) first.
  const rowY = (r: Row) => r.ticks.reduce((s, p) => s + p.y, 0) / r.ticks.length
  rows.sort((a, b) => rowY(b) - rowY(a))
  const pairs: Correspondence[] = []
  lines.forEach((l, k) => {
    rows.forEach((r, i) => {
      const image = crossing(l, r)
      if (image && image.x >= 0 && image.x <= img.width && image.y >= 0 && image.y <= img.height) {
        pairs.push({ image, field: { x: FIRST_LINE_X + 5 * k, y: cfg.hashY[i]! } })
      }
    })
  })
  if (pairs.length < 4) return null
  let H: Mat3
  try {
    H = calibrate(pairs)
  } catch {
    return null
  }
  const maxResidual = Math.max(...residuals(H, pairs))
  if (!(maxResidual < 0.75)) return null
  const polished = refitField(img, H, { cfg })
  return {
    H: polished.ok ? polished.H : H,
    lines: lines.length,
    ticks: rows[0]!.ticks.length + rows[1]!.ticks.length,
    maxResidual,
  }
}
