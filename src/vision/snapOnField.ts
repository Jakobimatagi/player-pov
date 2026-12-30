/**
 * Find the snap in field yards: the moment the players on the field start moving together.
 *
 * `findSnap` (autoSnap.ts) works in pixels, counts everyone in view and waits for half of them to
 * move at once. On real sideline film the benches, staff and cheerleaders stand still and outnumber
 * the receivers and backs, so the share can stay under half until the camera pans, well after the
 * snap. Here, with the field fitted on every frame:
 *
 * - each frame's foot points are projected to yards, so the camera's own motion is gone, and only
 *   people between the sidelines count;
 * - players are matched frame to frame in yards, mutual nearest neighbours only, so two linemen
 *   close together don't swap;
 * - players in the busiest band across the field (the two lines) count double, so the line firing
 *   outweighs a receiver in motion;
 * - the snap is where the moving share steps up and stays up: a defensive shift or one player in
 *   motion is short or small and loses to the whole field starting together.
 *
 * It always returns its best guess when the clip has motion to read, with a confidence, so the
 * caller can keep going and flag a close call instead of stopping. Pure.
 */
import { project, type Mat3, type Point } from './calibrate'
import type { MotionFrame, SnapGuess } from './autoSnap'

export interface SnapOnFieldOptions {
  /** Only the first this many seconds are searched. Default 9. */
  maxSeconds?: number
  /** Yards per second for a player to count as moving. Default 1.5. */
  moveSpeed?: number
  /** Faster than this many yards per second is not the same player. Default 15. */
  maxSpeed?: number
  /** Detections scoring below this are ignored. Default 0.3. */
  minScore?: number
  /** How much a player in the line band counts against one elsewhere. Default 3. */
  lineWeight?: number
  /** Seconds of quiet compared before a candidate snap. Default 1. */
  before?: number
  /** Seconds of motion compared after it. Default 0.6. */
  after?: number
  /** The step up, below which the guess counts as a close call. Default 0.2. */
  clearStep?: number
}

/** Whether a point is between the sidelines and the end lines (field yards, end zones included). */
function onField(p: Point): boolean {
  return (
    Number.isFinite(p.x) && Number.isFinite(p.y) && p.y > 0.3 && p.y < 52.7 && p.x > -1 && p.x < 121
  )
}

/** The x of the busiest 8-yard band across the field, 20 yards deep: where the lines stand. */
export function lineBand(players: readonly Point[]): number | null {
  let best = 0
  let at: number | null = null
  for (const p of players) {
    const n = players.filter((q) => Math.abs(q.x - p.x) <= 4 && Math.abs(q.y - p.y) <= 10).length
    if (n > best) {
      best = n
      at = p.x
    }
  }
  return best >= 4 ? at : null
}

/** Weighted share of players moving between two frames of field points. Null when too few match. */
export function fieldMotionShare(
  a: readonly Point[],
  b: readonly Point[],
  dt: number,
  opts: Pick<SnapOnFieldOptions, 'moveSpeed' | 'maxSpeed' | 'lineWeight'> = {},
): number | null {
  const moveSpeed = opts.moveSpeed ?? 1.5
  const maxStep = (opts.maxSpeed ?? 15) * dt
  const lineWeight = opts.lineWeight ?? 3
  if (!(dt > 0) || a.length < 4 || b.length < 4) return null
  const line = lineBand(a)
  const nearest = (p: Point, from: readonly Point[]) => {
    let k = -1
    let d = Infinity
    from.forEach((q, i) => {
      const e = Math.hypot(q.x - p.x, q.y - p.y)
      if (e < d) {
        d = e
        k = i
      }
    })
    return { k, d }
  }
  let moving = 0
  let total = 0
  let matched = 0
  a.forEach((p, i) => {
    const { k, d } = nearest(p, b)
    if (k < 0 || d > maxStep) return
    if (nearest(b[k]!, a).k !== i) return
    const w = line != null && Math.abs(p.x - line) <= 4 ? lineWeight : 1
    total += w
    matched++
    if (d / dt > moveSpeed) moving += w
  })
  return matched >= 4 ? moving / total : null
}

const mean = (v: readonly number[]) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0)
const median = (v: readonly number[]) => {
  if (!v.length) return 0
  const s = [...v].sort((x, y) => x - y)
  return s[Math.floor(s.length / 2)]!
}

/**
 * The snap from a share-of-movers curve: where it steps up and stays up. Shared by the yard and
 * pixel finders. Returns the best candidate, or null when the curve is too short to judge.
 */
export function snapFromMotion(
  motion: readonly { t: number; share: number }[],
  opts: Pick<SnapOnFieldOptions, 'before' | 'after' | 'clearStep'> = {},
): SnapGuess | null {
  const before = opts.before ?? 1
  const after = opts.after ?? 0.6
  const clearStep = opts.clearStep ?? 0.2
  if (motion.length < 6) return null
  // A 3-frame median takes out single-frame jumps of the detector.
  const sm = motion.map((_, i) =>
    median(motion.slice(Math.max(0, i - 1), i + 2).map((m) => m.share)),
  )
  const cands: { i: number; step: number; held: number }[] = []
  for (let i = 1; i < motion.length - 2; i++) {
    const t = motion[i]!.t
    const pre = sm.filter((_, k) => motion[k]!.t >= t - before && motion[k]!.t < t)
    const post = sm.filter((_, k) => motion[k]!.t >= t && motion[k]!.t <= t + after)
    if (pre.length === 0 || post.length < 2) continue
    // Held: the lowest point a little after the start, so a shift that stops doesn't count.
    const later = sm.filter((_, k) => motion[k]!.t >= t + 0.15 && motion[k]!.t <= t + after + 0.2)
    cands.push({ i, step: mean(post) - mean(pre), held: later.length ? Math.min(...later) : 0 })
  }
  if (cands.length === 0) return null
  // Sustained steps first; the earliest close to the best one is the start of the rise.
  const sustained = cands.filter((c) => c.held >= 0.3)
  const pool = sustained.length ? sustained : cands
  const top = Math.max(...pool.map((c) => c.step))
  const pick = pool.find((c) => c.step >= 0.9 * top)!
  // Walk back over frames already clearly above the quiet level: the first steps are slow.
  const quiet = median(
    motion
      .filter((m) => m.t < motion[pick.i]!.t - 0.2 && m.t >= motion[pick.i]!.t - before - 0.2)
      .map((m) => m.share),
  )
  let i = pick.i
  while (
    i > 0 &&
    motion[i - 1]!.share > quiet + 0.05 &&
    motion[pick.i]!.t - motion[i - 1]!.t <= 0.3
  )
    i--
  const clear = Math.max(0, Math.min(1, pick.step / clearStep))
  return {
    t: motion[i]!.t,
    confidence: sustained.length ? Math.min(1, clear) : Math.min(0.4, clear),
    motion: [...motion],
  }
}

/** The snap from detections and the per-frame field fit (`Hs[i]` for `frames[i]`, or null). */
export function findSnapOnField(
  frames: readonly MotionFrame[],
  Hs: readonly (Mat3 | null)[],
  opts: SnapOnFieldOptions = {},
): SnapGuess | null {
  const maxSeconds = opts.maxSeconds ?? 9
  const minScore = opts.minScore ?? 0.3
  const t0 = frames[0]?.t ?? 0
  const points: (Point[] | null)[] = frames.map((f, i) => {
    const H = Hs[i]
    if (!H || f.t - t0 > maxSeconds + 1e-9) return null
    return f.detections
      .filter((d) => d.score >= minScore)
      .map((d) => project(H, d.foot ?? { x: d.box.x + d.box.w / 2, y: d.box.y + d.box.h }))
      .filter(onField)
  })
  const motion: { t: number; share: number }[] = []
  for (let i = 1; i < frames.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    if (!a || !b) continue
    const share = fieldMotionShare(a, b, frames[i]!.t - frames[i - 1]!.t, opts)
    if (share != null) motion.push({ t: frames[i - 1]!.t, share })
  }
  return snapFromMotion(motion, opts)
}
