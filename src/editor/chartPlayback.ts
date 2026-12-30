/**
 * Where each charted player is at a moment of the play, for the chart's Play button. Pure.
 *
 * A leg takes its own `dur` (a tracked play's legs carry the timing the tracker measured), else
 * its length at its `speed`, else at a jog. Players start from their alignment at the snap.
 */
import type { Leg, LookSource, PlaySource } from '../play/sourceTypes'
import type { ChartPlayer } from './state'

/** Yards per second for a leg that gives neither a time nor a speed. */
const DEFAULT_SPEED = 6

export function legSeconds(leg: Leg, from: { x: number; y: number }, to: { x: number; y: number }) {
  if (leg.dur != null && leg.dur > 0) return leg.dur
  const len = Math.hypot(to.x - from.x, to.y - from.y)
  return len / (leg.speed != null && leg.speed > 0 ? leg.speed : DEFAULT_SPEED)
}

/** The legs drawn for a player: from the play for our side, from the look for theirs. */
export function legsOf(
  p: Pick<ChartPlayer, 'ref'>,
  source: Pick<PlaySource, 'players'>,
  look: Pick<LookSource, 'players'>,
): Leg[] {
  const list = p.ref.side === 'ours' ? source.players : look.players
  return list.find((q) => q.slot === p.ref.slot)?.legs ?? []
}

/** A player's spot at `t` seconds after the snap. Holds the last spot once the legs run out. */
export function spotAt(
  points: readonly { x: number; y: number }[],
  legs: readonly Leg[],
  t: number,
): { x: number; y: number } {
  const start = points[0] ?? { x: 0, y: 0 }
  if (t <= 0 || points.length < 2) return start
  let clock = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!
    const b = points[i]!
    const leg = legs[i - 1]
    const d = leg ? legSeconds(leg, a, b) : Math.hypot(b.x - a.x, b.y - a.y) / DEFAULT_SPEED
    if (t <= clock + d) {
      const k = d > 0 ? (t - clock) / d : 1
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }
    }
    clock += d
  }
  return points.at(-1)!
}

/** How long the charted play runs: the play's own duration, or the longest player's legs. */
export function playLength(
  players: readonly ChartPlayer[],
  source: Pick<PlaySource, 'players' | 'duration'>,
  look: Pick<LookSource, 'players'>,
): number {
  let longest = 0
  for (const p of players) {
    const legs = legsOf(p, source, look)
    let total = 0
    for (let i = 1; i < p.points.length; i++) {
      const leg = legs[i - 1]
      total += leg ? legSeconds(leg, p.points[i - 1]!, p.points[i]!) : 0
    }
    longest = Math.max(longest, total)
  }
  return Math.max(source.duration ?? 0, longest, 1)
}
