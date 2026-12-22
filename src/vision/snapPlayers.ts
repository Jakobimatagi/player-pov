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

/** A kick, from where players stand at the snap (field yards). */
export function specialTeams(
  players: readonly Point[],
  spot: SnapSpot | null,
): SpecialTeams | null {
  if (players.length >= 8) {
    // Kickoff: eight or more players in one line across the field, spread side line to side line.
    for (const p of players) {
      const inLine = players.filter((q) => Math.abs(q.x - p.x) <= 1.5)
      if (inLine.length >= 8) {
        const ys = inLine.map((q) => q.y)
        if (Math.max(...ys) - Math.min(...ys) >= 35) return 'kickoff'
      }
    }
  }
  if (spot) {
    // Punt or field goal: someone straight behind the center, eleven yards or more deep.
    const deep = players.some((p) => {
      const dx = spot.direction * (p.x - spot.losX)
      const dy = Math.abs(p.y - spot.ballY)
      return dx <= -6.5 && dx >= -16 && dy <= 2.5 && dx <= -11
    })
    if (deep) return 'punt or field goal'
  }
  return null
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
    .filter((r) => r.dx > -2 && r.dx < 0.5 && Math.abs(r.dy) < 4.2)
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
