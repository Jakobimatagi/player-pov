/**
 * Turn tracks into a play (issue #103).
 *
 * Pure. Takes the tracker's output (`track.ts`, or `decodeTracks` of what was stored) and the
 * clip's snap spot (`seed.ts`) and writes a `PlaySource` for the coach's side plus a
 * `LookSource` for the other side, ready for `compileSource` and the editor:
 *
 * - Each player's alignment is his snap point relative to the ball.
 * - His route is simplified to at most `MAX_LEGS` legs: Douglas–Peucker in space-time (the
 *   distance from each track point to where the leg puts him at that moment), splitting the
 *   worst stretch first until every point is within `tolerance` or the leg budget is spent.
 * - Each leg's `dur` comes from the timestamps, on a 1/16 s grid so the legs add up to the
 *   play's duration exactly (the schema compares the last waypoint's t to it with `===`). A leg
 *   the track says is faster than the schema allows is given more time from its neighbours.
 * - Each waypoint keeps the lowest confidence of its stretch of track, for the editor to flag.
 *
 * Field yards in, ball-relative yards out: dx downfield from the line of scrimmage, dy toward
 * the offense's left, whichever way the offense was moving in the clip.
 */
import type { Diagram } from '../diagram/types'

import type { TrackConfidence, WaypointConfidence } from '../editor/confidence'
import { MAX_LEGS, type SideKey } from '../editor/state'
import { fieldConfig, type FieldConfig } from '../field/fieldConfig'
import { alignOrigins, yToHash } from '../play/compileSource'
import { FIELD_LENGTH, FIELD_WIDTH } from '../play/coords'
import type {
  DefenderAnchor,
  Leg,
  LookPlayer,
  LookSource,
  PlaySide,
  PlaySource,
  SourceBall,
  SourcePlayer,
} from '../play/sourceTypes'
import type { Position } from '../play/types'
import type { SnapSpot } from './seed'
import type { IdentityTrack, TrackPoint, TrackResult } from './track'

/** Leg times are whole ticks of 1/16 s: exact in binary, so sums of `dur` are exact too. */
export const TICKS_PER_SECOND = 16
/** The schema rejects a waypoint reached faster than 11 yd/s; stay a little under. */
export const MAX_LEG_SPEED = 10.8
/** The schema's longest play, seconds. */
export const MAX_DURATION = 15

export interface ToSourceOptions {
  /** Where the ball was snapped, as used to seed the tracker. */
  snap: SnapSpot
  /** Which team the play is for. The other team becomes the look. Default offense. */
  side?: PlaySide
  name?: string
  id?: string
  formation?: string
  lookId?: string
  lookName?: string
  /**
   * Defense plays only: line our defenders up off the offense's receivers instead of fixed
   * yards, by slot (for example `{ cb_strong: 'strong#1' }`). Their alignment and legs are
   * written relative to the anchor so the play re-aligns against other formations, and still
   * compiles back to the tracked spots against this one.
   */
  anchors?: Readonly<Record<string, DefenderAnchor>>
  /** The ball plan. Default: the QB carries it from the snap to the end. */
  ball?: SourceBall
  /** Leg budget per player, at most `MAX_LEGS`. */
  maxLegs?: number
  /** Yards a track point may stray from its simplified leg. Default 0.5. */
  tolerance?: number
  config?: FieldConfig
}

export interface TrackedPlay {
  source: PlaySource
  look: LookSource
  confidence: TrackConfidence
  /** Things the coach should know that don't stop the play compiling. */
  warnings: string[]
  /**
   * The play redrawn as a play diagram (the Clean view), when the film named its formation
   * and play type. The source above stays the raw track.
   */
  clean?: Diagram
}

/** A track point in ball-relative yards, play time from the snap. */
interface RelPoint {
  t: number
  dx: number
  dy: number
  conf: number
  state: TrackPoint['state']
}

// ---------------------------------------------------------------------------------------------
// Simplification.
// ---------------------------------------------------------------------------------------------

export interface TimedPoint {
  t: number
  dx: number
  dy: number
}

/** Distance from `p` to where the chord a→b puts the player at p's time. */
function syncedDistance(p: TimedPoint, a: TimedPoint, b: TimedPoint): number {
  const span = b.t - a.t
  const u = span > 0 ? (p.t - a.t) / span : 0
  return Math.hypot(a.dx + (b.dx - a.dx) * u - p.dx, a.dy + (b.dy - a.dy) * u - p.dy)
}

/**
 * Indices of the points to keep, always including the first and last: Douglas–Peucker with a
 * leg budget. Each step splits the stretch whose worst point is furthest from where its leg
 * would put the player at that moment, so a stop, a cut and a change of pace all count as
 * corners. Stops when every point is within `tolerance` or there are `maxLegs` legs.
 */
export function simplifyTrack(
  points: readonly TimedPoint[],
  maxLegs: number,
  tolerance: number,
): number[] {
  const n = points.length
  if (n === 0) return []
  if (n === 1) return [0]
  const keep = new Set([0, n - 1])
  // Open stretches with their worst point.
  const worst = (i: number, j: number) => {
    let best = -1
    let dist = -1
    const a = points[i]!
    const b = points[j]!
    for (let k = i + 1; k < j; k++) {
      const d = syncedDistance(points[k]!, a, b)
      if (d > dist) {
        dist = d
        best = k
      }
    }
    return { i, j, k: best, dist }
  }
  const open = [worst(0, n - 1)]
  let legs = 1
  while (legs < maxLegs && open.length > 0) {
    let pick = 0
    for (let s = 1; s < open.length; s++) if (open[s]!.dist > open[pick]!.dist) pick = s
    const top = open[pick]!
    if (top.k < 0 || top.dist <= tolerance) break
    open.splice(pick, 1)
    keep.add(top.k)
    legs++
    open.push(worst(top.i, top.k), worst(top.k, top.j))
  }
  return [...keep].sort((a, b) => a - b)
}

/**
 * Whole-tick end times for each leg, given the ticks the track wants (`wanted`, one per leg,
 * increasing, the last one `total`) and the fewest ticks each leg needs to stay under the speed
 * limit (`need`). Every leg gets at least its need; otherwise each end stays as close to what
 * the track wants as it can. Requires `sum(need) <= total`.
 */
export function fitLegTicks(
  wanted: readonly number[],
  need: readonly number[],
  total: number,
): number[] {
  const n = wanted.length
  const after = new Array<number>(n).fill(0)
  for (let i = n - 2; i >= 0; i--) after[i] = after[i + 1]! + need[i + 1]!
  const out: number[] = []
  let prev = 0
  let before = 0
  for (let i = 0; i < n; i++) {
    before += need[i]!
    const lo = Math.max(before, prev + need[i]!)
    const hi = i === n - 1 ? total : total - after[i]!
    out.push(Math.min(hi, Math.max(lo, wanted[i]!)))
    prev = out[i]!
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// The play.
// ---------------------------------------------------------------------------------------------

const round2 = (v: number) => Math.round(v * 100) / 100 + 0

/** `o:<slot>` → `<slot>`, tidied to what the compiler and its source map accept. */
function slotOf(id: string): string {
  const raw = id.includes(':') ? id.slice(id.indexOf(':') + 1) : id
  let slot = raw.toLowerCase().replace(/[^a-z0-9_]/g, '_')
  if (!/^[a-z]/.test(slot)) slot = `p_${slot}`
  return slot
}

/** Lost runs are the last estimate, held; draw them as a straight line across the gap. */
function bridgeLost(points: RelPoint[]): RelPoint[] {
  const out = points.map((p) => ({ ...p }))
  let i = 0
  while (i < out.length) {
    if (out[i]!.state !== 'lost') {
      i++
      continue
    }
    let j = i
    while (j < out.length && out[j]!.state === 'lost') j++
    const a = out[i - 1]
    const b = out[j]
    if (a != null && b != null) {
      for (let k = i; k < j; k++) {
        const u = (out[k]!.t - a.t) / (b.t - a.t || 1)
        out[k]!.dx = a.dx + (b.dx - a.dx) * u
        out[k]!.dy = a.dy + (b.dy - a.dy) * u
      }
    }
    i = j
  }
  return out
}

interface Planned {
  track: IdentityTrack
  slot: string
  side: SideKey
  points: RelPoint[]
  /** Kept point indices; the first is the snap. */
  keep: number[]
  /** Rounded ball-relative position of each kept point. */
  at: { dx: number; dy: number }[]
  need: number[]
}

/** Fewest ticks to cover `dist` yards under the speed limit, and at least one. */
function ticksNeeded(dist: number): number {
  return Math.max(1, Math.ceil((dist / MAX_LEG_SPEED) * TICKS_PER_SECOND - 1e-9))
}

function stretchConfidence(points: readonly RelPoint[], from: number, to: number, t0: number) {
  let conf = 1
  let lost = false
  let template = true
  for (let k = from; k <= to; k++) {
    const p = points[k]!
    conf = Math.min(conf, p.conf)
    if (p.state === 'lost') lost = true
    if (p.state !== 'template') template = false
  }
  const end = points[to]!
  const out: WaypointConfidence = {
    conf: round2(conf),
    lost,
    template,
    t: Math.round((t0 + end.t) * 1000) / 1000,
  }
  return out
}

/** Unique jerseys per team: keep the tracked ones that are valid, fill the rest. */
function jerseys(tracks: readonly IdentityTrack[]): Map<IdentityTrack, number> {
  const out = new Map<IdentityTrack, number>()
  const used = new Set<number>()
  for (const t of tracks) {
    const j = t.jersey
    if (j != null && Number.isInteger(j) && j >= 0 && j <= 99 && !used.has(j)) {
      used.add(j)
      out.set(t, j)
    }
  }
  let next = 1
  for (const t of tracks) {
    if (out.has(t)) continue
    while (used.has(next)) next++
    used.add(next)
    out.set(t, next)
  }
  return out
}

function defaultBall(
  ours: readonly { slot: string; position: Position; align: { dx: number } }[],
  theirs: readonly { slot: string; position: Position; align: { dx: number } }[],
  side: PlaySide,
  duration: number,
): SourceBall {
  const offense = side === 'offense' ? ours : theirs
  const qb =
    offense.find((p) => p.position === 'QB') ??
    offense.find((p) => p.position === 'C') ??
    offense[0]
  return {
    snap: qb != null && qb.align.dx > -3 ? 'under-center' : 'shotgun',
    segments: [{ kind: 'carried', t0: 0, t1: duration, carrier: qb?.slot ?? 'qb' }],
  }
}

/**
 * Turn the tracks into a play for `options.side` against a look of the other team. Players
 * whose team the play is for go in `source.players`; the rest in `look.players`.
 */
export function tracksToSource(tracks: TrackResult, options: ToSourceOptions): TrackedPlay {
  const side: PlaySide = options.side ?? 'offense'
  const config = options.config ?? fieldConfig()
  const maxLegs = Math.max(1, Math.min(MAX_LEGS, Math.floor(options.maxLegs ?? MAX_LEGS)))
  const tolerance = options.tolerance ?? 0.5
  const { losX, ballY, direction } = options.snap
  const warnings: string[] = []
  const t0 = tracks.t0

  const lastT = Math.max(0, ...tracks.players.map((p) => (p.points.at(-1)?.t ?? t0) - t0))
  if (lastT > MAX_DURATION) {
    warnings.push(
      `The clip runs ${lastT.toFixed(1)} s after the snap; the play keeps the first ${MAX_DURATION} s.`,
    )
  }
  const end = Math.min(lastT, MAX_DURATION)

  // Slots, unique across both teams (the compiled play's ids are the slots).
  const taken = new Set<string>()
  const slotFor = (track: IdentityTrack) => {
    const base = slotOf(track.id)
    let slot = base
    for (let n = 2; taken.has(slot); n++) slot = `${base}_${n}`
    taken.add(slot)
    return slot
  }

  const planned: Planned[] = tracks.players.map((track) => {
    const slot = slotFor(track)
    const playerSide: SideKey = track.team === side ? 'ours' : 'theirs'
    const rel: RelPoint[] = track.points
      .filter((p) => p.t - t0 >= -1e-9 && p.t - t0 <= end + 1e-9)
      .map((p) => ({
        t: Math.max(0, p.t - t0),
        dx: direction * (p.x - losX),
        dy: direction * (p.y - ballY),
        conf: p.conf,
        state: p.state,
      }))
    const points = bridgeLost(rel)
    const keep = points.length >= 2 ? simplifyTrack(points, maxLegs, tolerance) : [0]
    const at = keep.map((k) => ({ dx: round2(points[k]?.dx ?? 0), dy: round2(points[k]?.dy ?? 0) }))
    // Line up on the right side of the ball, or the schema rejects the play.
    const first = at[0]
    if (first != null) {
      if (track.team === 'offense' && first.dx > -0.1) first.dx = -0.1
      if (track.team === 'defense' && first.dx < 0.1) first.dx = 0.1
    }
    const need: number[] = []
    for (let i = 1; i < at.length; i++) {
      const a = at[i - 1]!
      const b = at[i]!
      need.push(ticksNeeded(Math.hypot(b.dx - a.dx, b.dy - a.dy)))
    }
    return { track, slot, side: playerSide, points, keep, at, need }
  })

  // One clock for everyone: long enough for the track, and for the fastest route to stay legal.
  let total = Math.max(1, Math.round(end * TICKS_PER_SECOND))
  for (const p of planned)
    total = Math.max(
      total,
      p.need.reduce((a, b) => a + b, 0),
    )
  if (total > MAX_DURATION * TICKS_PER_SECOND) {
    warnings.push('Some routes are too fast to fit in a legal play; check the flagged legs.')
    total = MAX_DURATION * TICKS_PER_SECOND
  }
  const duration = total / TICKS_PER_SECOND

  const ourTracks = planned.filter((p) => p.side === 'ours').map((p) => p.track)
  const theirTracks = planned.filter((p) => p.side === 'theirs').map((p) => p.track)
  const numbers = new Map([...jerseys(ourTracks), ...jerseys(theirTracks)])

  const confidence: TrackConfidence = {}
  const built = planned.map((p) => {
    const legs: Leg[] = []
    const n = p.keep.length - 1
    if (n > 0) {
      const wanted = p.keep
        .slice(1)
        .map((k, i) => (i === n - 1 ? total : Math.round((p.points[k]?.t ?? 0) * TICKS_PER_SECOND)))
      // If the clock had to be cut, squeeze rather than fail: the compiler will flag speed.
      const need = p.need.reduce((a, b) => a + b, 0) > total ? p.need.map(() => 1) : p.need
      const ticks = fitLegTicks(wanted, need, total)
      let prev = 0
      for (let i = 0; i < n; i++) {
        const a = p.at[i]!
        const b = p.at[i + 1]!
        legs.push({
          to: { dx: round2(b.dx - a.dx), dy: round2(b.dy - a.dy) },
          dur: (ticks[i]! - prev) / TICKS_PER_SECOND,
        })
        prev = ticks[i]!
      }
    }
    const list: WaypointConfidence[] = [stretchConfidence(p.points, 0, 0, t0)]
    for (let i = 1; i < p.keep.length; i++) {
      list.push(stretchConfidence(p.points, p.keep[i - 1]! + 1, p.keep[i]!, t0))
    }
    confidence[`${p.side}:${p.slot}`] = list
    return {
      plan: p,
      player: {
        slot: p.slot,
        position: p.track.position,
        jersey: numbers.get(p.track)!,
        align: { dx: p.at[0]?.dx ?? 0, dy: p.at[0]?.dy ?? 0 },
        legs,
      },
    }
  })

  const lookSide: PlaySide = side === 'offense' ? 'defense' : 'offense'
  const look: LookSource = {
    id: options.lookId ?? 'tracked',
    name: options.lookName ?? 'Tracked',
    side: lookSide,
    players: built.filter((b) => b.plan.side === 'theirs').map((b) => b.player as LookPlayer),
  }

  // Ball spot, turned so the offense moves toward +x like every play file.
  const losField = direction === 1 ? losX : FIELD_LENGTH - losX
  const ballField = direction === 1 ? ballY : FIELD_WIDTH - ballY
  const yardLine = Math.round(Math.min(100, Math.max(0, losField - 10)) * 10) / 10
  const ours: SourcePlayer[] = built
    .filter((b) => b.plan.side === 'ours')
    .map((b) => ({ ...b.player }))

  const source: PlaySource = {
    sourceVersion: 1,
    ...(options.id != null ? { id: options.id } : {}),
    name: options.name ?? 'Tracked play',
    side,
    ...(options.formation != null ? { formation: options.formation } : {}),
    ballSpot: { yardLine, hash: yToHash(ballField, config) },
    duration,
    players: ours,
    defaultLookId: look.id,
    ball: options.ball ?? defaultBall(ours, look.players, side, duration),
    adjustments: [],
  }

  if (side === 'defense' && options.anchors != null) {
    anchorDefenders(source, look, options.anchors, config)
  }
  return { source, look, confidence, warnings }
}

/**
 * Rewrite anchored defenders' alignment and legs relative to their anchor, so the play compiles
 * back to the tracked spots against this look and re-aligns against any other.
 */
function anchorDefenders(
  source: PlaySource,
  look: LookSource,
  anchors: Readonly<Record<string, DefenderAnchor>>,
  config: FieldConfig,
): void {
  const anchored = source.players.filter((p) => {
    const a = anchors[p.slot]
    return a != null && a !== 'ball'
  })
  if (anchored.length === 0) return
  // Where an anchored player with zero offsets would stand: the anchor's own spot.
  const probe: PlaySource = {
    ...source,
    players: source.players.map((p) => {
      const anchor = anchors[p.slot]
      return anchor != null && anchor !== 'ball'
        ? { ...p, anchor, align: { dx: 0, dy: 0 }, legs: [] }
        : p
    }),
  }
  const origins = alignOrigins(probe, look, config)
  for (const p of anchored) {
    const base = origins.ours.get(p.slot)
    const mirror = origins.oursMirror.get(p.slot) ?? 1
    if (base == null) continue
    const y = origins.ballY + p.align.dy
    p.anchor = anchors[p.slot]
    p.align = { dx: p.align.dx, dy: round2(mirror * (y - base.y)) }
    if (mirror === -1)
      p.legs = p.legs.map((leg) => ({ ...leg, to: { dx: leg.to.dx, dy: -leg.to.dy + 0 } }))
  }
}
