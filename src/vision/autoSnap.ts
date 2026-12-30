/**
 * Find the snap from player motion (issue #106): the moment most players start moving at once.
 *
 * Runs on raw detections, before the clip is calibrated, so it works in pixels: each frame's
 * foot points are matched to the previous frame's (nearest neighbour), every displacement is
 * scaled by the box height (a far player moves fewer pixels for the same speed) and the camera's
 * own motion is removed by subtracting the median displacement (a pan moves everyone). A player
 * is moving when his scaled speed passes `moveSpeed`.
 *
 * The snap is the last quiet frame before the share of moving players climbs past `moveShare`
 * and stays there for `hold` seconds. A Hudl clip starts near the snap, so only its first
 * `maxSeconds` are searched. Pure.
 */
import type { Point } from './calibrate'

export interface MotionDetection {
  box: { x: number; y: number; w: number; h: number }
  score: number
  foot?: Point
}

export interface MotionFrame {
  t: number
  detections: readonly MotionDetection[]
}

export interface AutoSnapOptions {
  /** Only the first this many seconds are searched. Default 4. */
  maxSeconds?: number
  /** Box heights per second for a player to count as moving. Default 0.5. */
  moveSpeed?: number
  /** Share of matched players that must be moving. Default 0.5. */
  moveShare?: number
  /** Share below which the frame counts as quiet (pre-snap). Default 0.25. */
  quietShare?: number
  /** Seconds the motion must last, so a false start or a jump in boxes doesn't count. Default 0.3. */
  hold?: number
  /** Detections scoring below this are ignored. Default 0.3. */
  minScore?: number
  /** A match farther than this many box heights is not the same player. Default 1. */
  maxJump?: number
}

export interface SnapGuess {
  /** Clip seconds of the snap frame. */
  t: number
  /** 0–1: how sharply the field went from still to moving. */
  confidence: number
  /** Share of moving players per frame pair, for a chart or debugging. */
  motion: { t: number; share: number }[]
}

const footOf = (d: MotionDetection): Point =>
  d.foot ?? { x: d.box.x + d.box.w / 2, y: d.box.y + d.box.h }

function median(values: number[]): number {
  if (values.length === 0) return 0
  const s = [...values].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

/** Share of players moving between two frames, with the camera's motion removed. */
export function motionShare(
  prev: MotionFrame,
  next: MotionFrame,
  opts: Pick<AutoSnapOptions, 'moveSpeed' | 'minScore' | 'maxJump'> = {},
): number | null {
  const moveSpeed = opts.moveSpeed ?? 0.5
  const minScore = opts.minScore ?? 0.3
  const maxJump = opts.maxJump ?? 1
  const dt = next.t - prev.t
  if (!(dt > 0)) return null
  const a = prev.detections.filter((d) => d.score >= minScore)
  const b = next.detections.filter((d) => d.score >= minScore)
  if (a.length < 4 || b.length < 4) return null
  const moves: { dx: number; dy: number; h: number }[] = []
  for (const d of a) {
    const p = footOf(d)
    let best: { q: Point; dist: number; h: number } | null = null
    for (const e of b) {
      const q = footOf(e)
      const dist = Math.hypot(q.x - p.x, q.y - p.y)
      if (best == null || dist < best.dist) best = { q, dist, h: e.box.h }
    }
    const h = Math.max(1, (d.box.h + (best?.h ?? d.box.h)) / 2)
    if (best == null || best.dist > maxJump * h) continue
    moves.push({ dx: best.q.x - p.x, dy: best.q.y - p.y, h })
  }
  if (moves.length < 4) return null
  const panX = median(moves.map((m) => m.dx))
  const panY = median(moves.map((m) => m.dy))
  let moving = 0
  for (const m of moves) {
    const speed = Math.hypot(m.dx - panX, m.dy - panY) / m.h / dt
    if (speed > moveSpeed) moving++
  }
  return moving / moves.length
}

/** Share of moving players per frame pair in the searched window, stamped with the earlier frame. */
export function pixelMotion(
  frames: readonly MotionFrame[],
  opts: AutoSnapOptions = {},
): { t: number; share: number }[] {
  const maxSeconds = opts.maxSeconds ?? 4
  const sorted = [...frames].sort((x, y) => x.t - y.t)
  const t0 = sorted[0]?.t ?? 0
  const window = sorted.filter((f) => f.t - t0 <= maxSeconds + 1e-9)
  const motion: { t: number; share: number }[] = []
  for (let i = 1; i < window.length; i++) {
    const share = motionShare(window[i - 1]!, window[i]!, opts)
    if (share != null) motion.push({ t: window[i - 1]!.t, share })
  }
  return motion
}

/** The snap, or null when no clear start of motion is found in the searched window. */
export function findSnap(
  frames: readonly MotionFrame[],
  opts: AutoSnapOptions = {},
): SnapGuess | null {
  const maxSeconds = opts.maxSeconds ?? 4
  const moveShare = opts.moveShare ?? 0.5
  const quietShare = opts.quietShare ?? 0.25
  const hold = opts.hold ?? 0.3
  const sorted = [...frames].sort((x, y) => x.t - y.t)
  const t0 = sorted[0]?.t ?? 0
  const window = sorted.filter((f) => f.t - t0 <= maxSeconds + 1e-9)
  const motion: { t: number; share: number }[] = []
  for (let i = 1; i < window.length; i++) {
    const share = motionShare(window[i - 1]!, window[i]!, opts)
    // A pair is stamped with its earlier frame: motion "from" that frame.
    if (share != null) motion.push({ t: window[i - 1]!.t, share })
  }
  for (let i = 0; i < motion.length; i++) {
    if (motion[i]!.share < moveShare) continue
    const start = motion[i]!.t
    const held = motion.filter((m) => m.t >= start && m.t < start + hold)
    if (held.length === 0 || held.some((m) => m.share < moveShare)) continue
    // Walk back to the last quiet frame: that is the snap.
    let j = i
    while (j > 0 && motion[j - 1]!.share >= quietShare) j--
    const before = motion.slice(Math.max(0, j - 5), j).map((m) => m.share)
    const after = held.map((m) => m.share)
    const quiet = before.length ? before.reduce((s, v) => s + v, 0) / before.length : 0
    const busy = after.reduce((s, v) => s + v, 0) / after.length
    return {
      t: motion[j]!.t,
      confidence: Math.max(0, Math.min(1, busy - quiet)),
      motion,
    }
  }
  return null
}
