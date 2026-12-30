/**
 * Clean up who is on the field at the snap before tracking (pure):
 *
 * - `isReferee`: black and white vertical stripes across the jersey.
 * - `specialTeams`: kickoffs (a line across the whole field and no crowd at a ball), punts and
 *   field goals (an offensive player far behind the center), which aren't charted.
 * - `fillLine`: the offensive line stands shoulder to shoulder, so the detector often draws two
 *   linemen as one box. Missing linemen are filled in at their usual splits from the center.
 * - `mergeCrop`: detections from a closer look at the line replace the coarse ones there.
 */

import type { Point } from './calibrate'
import type { SnapSpot } from './seed'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

interface Pixels {
  width: number
  height: number
  data: ArrayLike<number>
}

/** Stripe count and contrast across the jersey (rows 20–50% down the box). */
export function stripes(img: Pixels, box: Box): { flips: number; contrast: number } {
  const x0 = Math.max(0, Math.round(box.x + box.w * 0.2))
  const x1 = Math.min(img.width - 1, Math.round(box.x + box.w * 0.8))
  const y0 = Math.max(0, Math.round(box.y + box.h * 0.2))
  const y1 = Math.min(img.height - 1, Math.round(box.y + box.h * 0.5))
  if (x1 - x0 < 5 || y1 - y0 < 2) return { flips: 0, contrast: 0 }
  const cols: number[] = []
  for (let x = x0; x <= x1; x++) {
    let g = 0
    let n = 0
    for (let y = y0; y <= y1; y++) {
      const i = (y * img.width + x) * 4
      g += (img.data[i]! + img.data[i + 1]! + img.data[i + 2]!) / 3
      n++
    }
    cols.push(g / n)
  }
  const sorted = [...cols].sort((a, b) => a - b)
  const lo = sorted[Math.floor(sorted.length * 0.15)]!
  const hi = sorted[Math.floor(sorted.length * 0.85)]!
  const mid = (lo + hi) / 2
  let flips = 0
  let prev = 0
  for (const g of cols) {
    const s = g > mid + 8 ? 1 : g < mid - 8 ? -1 : 0
    if (s !== 0 && prev !== 0 && s !== prev) flips++
    if (s !== 0) prev = s
  }
  return { flips, contrast: hi - lo }
}

/** A referee's shirt: at least two dark and two light stripes, strongly apart. */
export function isReferee(img: Pixels, box: Box): boolean {
  const { flips, contrast } = stripes(img, box)
  return flips >= 4 && contrast >= 70
}

export type SpecialTeams = 'kickoff' | 'punt or field goal'

/** Whether a foot spot is on the field; the bench and the chain crew stand just past the paint. */
export function inBounds(p: Point): boolean {
  return Number.isFinite(p.x) && Number.isFinite(p.y) && p.y > 0.3 && p.y < 52.7
}

interface Shirt {
  r: number
  g: number
  b: number
}

/**
 * People in neither team's colours: officials whose stripes are too fine to count from far off,
 * and coaches. Against a team in a real colour, a grey shirt or a near-black one stands out even
 * when it is the nearest match. Teams in white, grey or black can't be judged this way.
 */
export function wrongShirts(
  shirts: readonly (Shirt | null)[],
  teams: readonly number[],
): boolean[] {
  const top = (c: Shirt) => Math.max(c.r, c.g, c.b)
  const tint = (c: Shirt) => (top(c) - Math.min(c.r, c.g, c.b)) / Math.max(1, top(c))
  const mid = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0
  const out = shirts.map(() => false)
  for (const k of new Set(teams)) {
    const mine = shirts.filter((c, i): c is Shirt => c != null && teams[i] === k)
    if (mine.length < 5) continue
    const usualTint = mid(mine.map(tint))
    const usualTop = mid(mine.map(top))
    if (usualTint < 0.25) continue
    shirts.forEach((c, i) => {
      if (c == null || teams[i] !== k) return
      out[i] = tint(c) < usualTint * 0.5 || top(c) < usualTop * 0.4
    })
  }
  return out
}

/**
 * A kickoff: eight or more players in one line across the field, spread sideline to sideline,
 * with no crowd anywhere along it. Ask it only when no line of scrimmage was found: a spread
 * offense whose linemen merged into a few boxes looks the same.
 */
export function kickoffLine(players: readonly Point[]): boolean {
  if (players.length < 8) return false
  for (const p of players) {
    const inLine = players.filter((q) => Math.abs(q.x - p.x) <= 1.5)
    if (inLine.length < 8) continue
    const ys = inLine.map((q) => q.y).sort((a, b) => a - b)
    if (ys.at(-1)! - ys[0]! < 35) continue
    const near = players.filter((q) => Math.abs(q.x - p.x) <= 3).map((q) => q.y)
    const crowd = Math.max(...near.map((y) => near.filter((v) => v >= y && v <= y + 8).length))
    if (crowd < 5) return true
  }
  return false
}

/** A punt or field goal look: someone straight behind the center, 11 to 16 yards deep. */
export function puntLook(offense: readonly Point[], spot: SnapSpot): SpecialTeams | null {
  const deep = offense.some((p) => {
    const dx = spot.direction * (p.x - spot.losX)
    return dx <= -11 && dx >= -16 && Math.abs(p.y - spot.ballY) <= 2.5
  })
  return deep ? 'punt or field goal' : null
}

/** A kick, from where players stand at the snap (field yards). */
export function specialTeams(
  players: readonly Point[],
  spot: SnapSpot | null,
): SpecialTeams | null {
  if (kickoffLine(players)) return 'kickoff'
  return spot ? puntLook(players, spot) : null
}

/** Usual splits from the center, yards toward the offense's left. */
const SPLITS: readonly { dy: number; pos: 'LT' | 'LG' | 'C' | 'RG' | 'RT' }[] = [
  { dy: 2.8, pos: 'LT' },
  { dy: 1.4, pos: 'LG' },
  { dy: 0, pos: 'C' },
  { dy: -1.4, pos: 'RG' },
  { dy: -2.8, pos: 'RT' },
]

/**
 * Field spots for the linemen the detector missed: as many as the five less the offensive
 * players seen on the line, at the usual splits farthest from anyone seen (two linemen drawn as
 * one box sit between two splits, so one of them is filled).
 */
export function missingLinemen(
  offense: readonly Point[],
  spot: SnapSpot,
): { at: Point; pos: (typeof SPLITS)[number]['pos'] }[] {
  const line = offense
    .map((p) => ({
      dx: spot.direction * (p.x - spot.losX),
      dy: spot.direction * (p.y - spot.ballY),
    }))
    .filter((r) => r.dx > -2.6 && r.dx < 0.5 && Math.abs(r.dy) < 4.2)
  const need = Math.max(0, SPLITS.length - line.length)
  if (need === 0) return []
  return SPLITS.map((s) => ({
    s,
    gap: line.length ? Math.min(...line.map((r) => Math.abs(r.dy - s.dy))) : Infinity,
  }))
    .sort((a, b) => b.gap - a.gap)
    .slice(0, need)
    .map(({ s }) => ({
      pos: s.pos,
      at: { x: spot.losX - spot.direction * 0.6, y: spot.ballY + spot.direction * s.dy },
    }))
}

const iou = (a: Box, b: Box) => {
  const x0 = Math.max(a.x, b.x)
  const y0 = Math.max(a.y, b.y)
  const x1 = Math.min(a.x + a.w, b.x + b.w)
  const y1 = Math.min(a.y + a.h, b.y + b.h)
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0)
  return inter / (a.w * a.h + b.w * b.h - inter || 1)
}

/**
 * Replace the coarse detections whose feet fall in `crop` with the closer look's, dropping
 * close-look boxes cut by the crop's edge (a player half in view).
 */
export function mergeCrop<D extends { box: Box; score: number }>(
  coarse: readonly D[],
  fine: readonly D[],
  crop: Box,
): D[] {
  const inside = (b: Box) => {
    const fx = b.x + b.w / 2
    const fy = b.y + b.h
    return fx >= crop.x && fx <= crop.x + crop.w && fy >= crop.y && fy <= crop.y + crop.h
  }
  const edge = (b: Box) =>
    b.x <= crop.x + 1 ||
    b.y <= crop.y + 1 ||
    b.x + b.w >= crop.x + crop.w - 1 ||
    b.y + b.h >= crop.y + crop.h - 1
  const kept = coarse.filter((d) => !inside(d.box))
  const added: D[] = []
  for (const d of [...fine].sort((a, b) => b.score - a.score)) {
    if (d.score < 0.3 || edge(d.box) || !inside(d.box)) continue
    if (added.some((a) => iou(a.box, d.box) > 0.5)) continue
    added.push(d)
  }
  // Nothing better found: keep what there was.
  if (added.length < coarse.filter((d) => inside(d.box)).length) return [...coarse]
  return [...kept, ...added]
}

/**
 * Detections from close-ups (tiles of the frame at full size) merged with the whole frame's:
 * every close-up box not cut by its tile's edge, then the whole frame's boxes that no close-up
 * box overlaps. A whole-frame box holding two or more close-up players (linemen drawn as one)
 * goes.
 */
export function mergeTiles<D extends { box: Box; score: number }>(
  coarse: readonly D[],
  tiles: readonly { rect: Box; dets: readonly D[] }[],
): D[] {
  const fine: D[] = []
  for (const t of tiles) {
    const r = t.rect
    for (const d of t.dets) {
      const b = d.box
      const cut =
        (b.x <= r.x + 1 && r.x > 0) ||
        (b.y <= r.y + 1 && r.y > 0) ||
        b.x + b.w >= r.x + r.w - 1 ||
        b.y + b.h >= r.y + r.h - 1
      if (d.score < 0.3 || cut) continue
      fine.push(d)
    }
  }
  // One box per player across overlapping tiles.
  const kept: D[] = []
  for (const d of [...fine].sort((a, b) => b.score - a.score)) {
    if (!kept.some((k) => iou(k.box, d.box) > 0.45)) kept.push(d)
  }
  const centre = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
  const holds = (outer: Box, inner: Box) => {
    const c = centre(inner)
    return c.x > outer.x && c.x < outer.x + outer.w && c.y > outer.y && c.y < outer.y + outer.h
  }
  for (const d of coarse) {
    if (kept.some((k) => iou(k.box, d.box) > 0.3)) continue
    if (kept.filter((k) => holds(d.box, k.box)).length >= 2) continue
    kept.push(d)
  }
  return kept
}

/** Overlapping tiles covering `area`, each about `size` px on its long side. */
export function tilesOver(area: Box, size: number, overlap = 0.2): Box[] {
  const nx = Math.max(1, Math.ceil(area.w / (size * (1 - overlap))))
  const ny = Math.max(1, Math.ceil(area.h / (size * (1 - overlap))))
  const w = Math.min(area.w, Math.ceil(area.w / nx / (1 - overlap)))
  const h = Math.min(area.h, Math.ceil(area.h / ny / (1 - overlap)))
  const out: Box[] = []
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const x = nx === 1 ? area.x : area.x + Math.round(((area.w - w) * i) / (nx - 1))
      const y = ny === 1 ? area.y : area.y + Math.round(((area.h - h) * j) / (ny - 1))
      out.push({ x, y, w, h })
    }
  }
  return out
}
