/**
 * How much to trust each waypoint of a tracked play (issue #103).
 *
 * `vision/toSource.ts` turns the tracker's output into a play and keeps, per waypoint, the
 * lowest confidence of the track stretch it stands for. The editor loads that alongside the
 * source, flags the weak waypoints, and walks the coach through them ("Next weak point"), each
 * one jumping the clip to the moment it came from. Pure; no React.
 */

import type { EditorState, LegRef, PlayerRef, SideKey } from './state'

/** One waypoint's evidence from the tracker. */
export interface WaypointConfidence {
  /** Lowest tracker confidence (0–1) over the stretch of track this waypoint stands for. */
  conf: number
  /** The player was lost somewhere in that stretch; the path there is a guess. */
  lost: boolean
  /** The player was on his template spot (linemen), not tracked; never flagged. */
  template: boolean
  /** Seconds on the clip's clock: where to seek the video to check this waypoint. */
  t: number
}

/**
 * Per player, keyed `ours:<slot>` / `theirs:<slot>`. Index 0 is the alignment (leg -1); index
 * i + 1 is the end of leg i. `null` means there is nothing to check: the coach drew or moved it.
 */
export type TrackConfidence = Record<string, (WaypointConfidence | null)[]>

/** Waypoints under this confidence are flagged. Detected points usually score 0.6–0.9. */
export const WEAK_BELOW = 0.4

export function confidenceKey(ref: PlayerRef): string {
  return `${ref.side}:${ref.slot}`
}

export interface WeakPoint {
  /** leg -1 is the alignment point. */
  ref: LegRef
  conf: number
  lost: boolean
  /** Clip seconds to seek to. */
  t: number
}

export function isWeak(c: WaypointConfidence | null | undefined, below = WEAK_BELOW): boolean {
  return c != null && !c.template && (c.lost || c.conf < below)
}

/**
 * Every weak waypoint, in the order the coach should check them: by clip time, then ours
 * before theirs, then by slot and leg so the order is stable.
 */
export function weakPoints(
  s: Pick<EditorState, 'source' | 'look' | 'confidence'>,
  below = WEAK_BELOW,
): WeakPoint[] {
  const conf = s.confidence
  if (conf == null) return []
  const out: WeakPoint[] = []
  const visit = (side: SideKey, slot: string, legCount: number) => {
    const list = conf[confidenceKey({ side, slot })]
    if (list == null) return
    // Only waypoints that still exist: the alignment plus one per leg.
    for (let i = 0; i <= legCount && i < list.length; i++) {
      const c = list[i]
      if (c == null || !isWeak(c, below)) continue
      out.push({ ref: { side, slot, leg: i - 1 }, conf: c.conf, lost: c.lost, t: c.t })
    }
  }
  for (const p of s.source.players) visit('ours', p.slot, p.legs.length)
  for (const p of s.look.players) visit('theirs', p.slot, p.legs.length)
  const sideRank = (side: SideKey) => (side === 'ours' ? 0 : 1)
  return out.sort(
    (a, b) =>
      a.t - b.t ||
      sideRank(a.ref.side) - sideRank(b.ref.side) ||
      (a.ref.slot < b.ref.slot ? -1 : a.ref.slot > b.ref.slot ? 1 : 0) ||
      a.ref.leg - b.ref.leg,
  )
}

/**
 * The weak point after `current` in `weakPoints` order, wrapping round to the first. With no
 * current one (or one that is no longer weak) it is the first weak point after `current`'s
 * clip time, or the first overall. Undefined when nothing is weak.
 */
export function nextWeakPoint(
  points: readonly WeakPoint[],
  current: { ref: LegRef; t?: number } | null,
): WeakPoint | undefined {
  if (points.length === 0) return undefined
  if (current == null) return points[0]
  const at = points.findIndex(
    (p) =>
      p.ref.side === current.ref.side &&
      p.ref.slot === current.ref.slot &&
      p.ref.leg === current.ref.leg,
  )
  if (at >= 0) return points[(at + 1) % points.length]
  if (current.t != null) {
    const t = current.t
    return points.find((p) => p.t > t) ?? points[0]
  }
  return points[0]
}

// ---------------------------------------------------------------------------------------------
// Keeping the confidence lined up with the legs as the coach edits (used by the reducer).
// ---------------------------------------------------------------------------------------------

function edit(
  conf: TrackConfidence | null,
  ref: PlayerRef,
  fn: (list: (WaypointConfidence | null)[]) => (WaypointConfidence | null)[],
): TrackConfidence | null {
  if (conf == null) return conf
  const key = confidenceKey(ref)
  const list = conf[key]
  if (list == null) return conf
  return { ...conf, [key]: fn([...list]) }
}

/** The coach moved waypoint `index` (0 = alignment): it is reviewed, so stop flagging it. */
export function confidenceReviewed(
  conf: TrackConfidence | null,
  ref: PlayerRef,
  index: number,
): TrackConfidence | null {
  return edit(conf, ref, (list) => {
    if (index >= 0 && index < list.length) list[index] = null
    return list
  })
}

/** The coach inserted a waypoint before `index`: it has no track evidence. */
export function confidenceInserted(
  conf: TrackConfidence | null,
  ref: PlayerRef,
  index: number,
): TrackConfidence | null {
  return edit(conf, ref, (list) => {
    list.splice(Math.min(index, list.length), 0, null)
    return list
  })
}

/** The coach removed waypoint `index`. */
export function confidenceRemoved(
  conf: TrackConfidence | null,
  ref: PlayerRef,
  index: number,
): TrackConfidence | null {
  return edit(conf, ref, (list) => {
    if (index >= 0 && index < list.length) list.splice(index, 1)
    return list
  })
}

/** A side was lined up from a formation preset: its alignments are no longer the tracker's. */
export function confidenceForgetSide(
  conf: TrackConfidence | null,
  side: SideKey,
): TrackConfidence | null {
  if (conf == null) return conf
  const prefix = `${side}:`
  const next: TrackConfidence = {}
  for (const [key, list] of Object.entries(conf)) if (!key.startsWith(prefix)) next[key] = list
  return next
}
