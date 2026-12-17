import { offenseAt, type Snap } from './engine'
import type { Pt } from './field'
import type { Runner } from './plays'

/**
 * Scan and tap, for the in-the-pocket view: after the snap the quarterback's eyes move
 * through the reads on their own, and one tap throws to whoever he is looking at. The skill
 * is timing: knowing which read is open and letting it go before the eyes move on.
 */

/** When a receiver reaches his break, in seconds after the snap. */
export function breakTime(runner: Runner): number | null {
  if (runner.points.length < 2) return null
  const first = runner.points[0] as Pt
  return 0.12 + Math.hypot(first.x - runner.start.x, first.d - runner.start.d) / runner.speed
}

export interface Read {
  /** Index into snap.offense. */
  target: number
  /** When the eyes arrive on him, in seconds after the snap. */
  from: number
}

/** How fast the eyes move, picked by the player. The rush is the same at every level. */
export type Level = 'high-school' | 'college' | 'nfl'

export const LEVELS: readonly { id: Level; label: string }[] = [
  { id: 'high-school', label: 'High school' },
  { id: 'college', label: 'College' },
  { id: 'nfl', label: 'NFL' },
]

interface Pace {
  /** The first look comes during the drop. */
  firstLook: number
  /** The shortest time the eyes stay on one read. */
  dwell: number
}

/** The eyes get to a receiver a beat before he breaks, so the throw can be on time. */
const LEAD = 0.45

export const PACE: Record<Level, Pace> = {
  'high-school': { firstLook: 0.45, dwell: 0.75 },
  college: { firstLook: 0.35, dwell: 0.55 },
  nfl: { firstLook: 0.3, dwell: 0.42 },
}
/** How long the head takes to turn from one read to the next. */
export const TURN = 0.18

/**
 * The order the eyes go in: each receiver in the order he comes open at his break, then the
 * back as the checkdown when he is out on a route.
 */
export function scanPlan(snap: Snap, level: Level = 'college'): Read[] {
  const { firstLook, dwell } = PACE[level]
  const rb = snap.offense.findIndex((r) => r.slot === 'RB')
  const outs = snap.eligible
    .filter((i) => i !== rb)
    .map((i) => ({ i, at: breakTime(snap.offense[i] as Runner) ?? 1 }))
    .sort((a, b) => a.at - b.at || a.i - b.i)
  const plan: Read[] = []
  let last = -Infinity
  for (const { i, at } of outs) {
    const from = Math.max(firstLook, last + dwell, at - LEAD)
    plan.push({ target: i, from })
    last = from
  }
  if (rb >= 0 && snap.eligible.includes(rb)) {
    plan.push({ target: rb, from: Math.max(firstLook, last + dwell) })
  }
  return plan
}

/** Who the eyes are on at time t: null before the first look. */
export function eyesOn(plan: readonly Read[], t: number): number | null {
  let on: number | null = null
  for (const read of plan) if (t >= read.from) on = read.target
  return on
}

/** The spot the eyes are looking at, turning smoothly from one read to the next. */
export function eyesFocus(snap: Snap, plan: readonly Read[], t: number): Pt | null {
  let k = -1
  for (let n = 0; n < plan.length; n += 1) if (t >= (plan[n] as Read).from) k = n
  if (k < 0) return null
  const now = plan[k] as Read
  const at = offenseAt(snap, now.target, t)
  const before = plan[k - 1]
  const u = Math.min(1, (t - now.from) / TURN)
  if (before == null || u >= 1) return at
  const was = offenseAt(snap, before.target, t)
  const e = u * u * (3 - 2 * u)
  return { x: was.x + (at.x - was.x) * e, d: was.d + (at.d - was.d) * e }
}
