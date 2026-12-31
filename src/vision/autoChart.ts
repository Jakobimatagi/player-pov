/**
 * Chart a tracked play without the coach: the offense's formation at the snap, each receiver's
 * route and the play type (run or pass, which way, how deep).
 *
 * Pure rules on the tracked yard paths, so a coach can read why a label came out and the rules
 * can be tuned from the corrections coaches make. Everything is ball-relative: dx downfield
 * from the line of scrimmage, dy toward the offense's left, as in `toSource.ts`.
 *
 * - Roles come from where players stand at the snap, not from the seed's guessed positions:
 *   the five offensive players on the line nearest the ball are the line, the deepest player
 *   right behind the center is the quarterback, other backfield players are backs, the rest
 *   are receivers (on the line next to the tackle = tight end).
 * - A route is the receiver's path in his own frame (up = downfield, out = toward his own
 *   sideline), split at its sharpest turn into a stem and a break, then named by the stem's
 *   depth and the break's direction (route tree names from `playbook/routeTree.ts`).
 * - Run or pass is a vote: the quarterback dropping, the line stepping back and receivers
 *   getting deep say pass; the line firing forward and a back crossing the line early say run.
 */

import type { Point } from './calibrate'
import type { SnapSpot } from './seed'
import type { TrackResult } from './track'

export type Role = 'OL' | 'QB' | 'RB' | 'TE' | 'WR'
export type Side = 'left' | 'right'

export const ROUTE_LABELS = [
  'go',
  'seam',
  'post',
  'corner',
  'slant',
  'hitch',
  'curl',
  'comeback',
  'quick-out',
  'out',
  'in',
  'dig',
  'drag',
  'flat',
  'wheel',
  'swing',
  'check-flat',
  'block',
] as const
export type RouteLabel = (typeof ROUTE_LABELS)[number]

export const PLAY_TYPES = [
  'inside run left',
  'inside run right',
  'outside run left',
  'outside run right',
  'quick pass',
  'dropback pass',
  'play action',
  'screen',
] as const
export type PlayType = (typeof PLAY_TYPES)[number]

export interface ChartedPlayer {
  /** The track's id. */
  id: string
  role: Role
  side: Side
  /** Alignment at the snap, ball-relative yards. */
  align: { dx: number; dy: number }
  /** Receivers and backs only. */
  route?: RouteLabel
  /** 0–1: how clearly the path fits its route. */
  routeConfidence?: number
}

export interface AutoChart {
  /** e.g. "Gun Trips Right", "Pistol 2x2", "Under center I". */
  formation: string
  /** Backs then tight ends, e.g. "11". */
  personnel: string
  backfield: 'gun' | 'pistol' | 'under center'
  /** Receivers (wide and tight) on each side. */
  count: { left: number; right: number }
  strength: Side | 'balanced'
  playType: PlayType
  /** 0–1: how lopsided the run/pass vote was. */
  playTypeConfidence: number
  /** On a run, the track id of the back or quarterback who carried it. */
  carrierId?: string
  players: ChartedPlayer[]
  /** Short reasons, for the coach and for tuning. */
  notes: string[]
}

interface RelPath {
  id: string
  t: number[]
  dx: number[]
  dy: number[]
}

const sideOf = (dy: number): Side => (dy >= 0 ? 'left' : 'right')

function relPaths(tracks: TrackResult, snap: SnapSpot): RelPath[] {
  const { losX, ballY, direction } = snap
  return tracks.players
    .filter((p) => p.team === 'offense' && p.points.length > 0)
    .map((p) => ({
      id: p.id,
      t: p.points.map((q) => q.t - tracks.t0),
      dx: p.points.map((q) => direction * (q.x - losX)),
      dy: p.points.map((q) => direction * (q.y - ballY)),
    }))
}

/** Index of the first sample at or after `t` seconds, or the last one. */
function at(path: RelPath, t: number): number {
  const i = path.t.findIndex((s) => s >= t)
  return i < 0 ? path.t.length - 1 : i
}

// ---------------------------------------------------------------------------------------------
// Roles and formation.
// ---------------------------------------------------------------------------------------------

export function assignRoles(
  snapAligns: readonly { id: string; dx: number; dy: number }[],
): Map<string, Role> {
  const roles = new Map<string, Role>()
  // The center: nearest the ball side to side among those up on the line.
  const center = snapAligns
    .filter((a) => a.dx > -1.6 && Math.abs(a.dy) < 1.5)
    .sort((a, b) => b.dx - a.dx || Math.abs(a.dy) - Math.abs(b.dy))[0]
  // Quarterback: right behind the center when under center; in the gun he may stand a step or two
  // to either side. A guard a little off the ball is neither.
  const qb = snapAligns
    .filter(
      (a) =>
        a !== center &&
        a.dx <= (center?.dx ?? 0) - 0.3 &&
        a.dx >= -8 &&
        (a.dx > -2.5
          ? Math.abs(a.dy - (center?.dy ?? 0)) <= 0.8
          : Math.min(Math.abs(a.dy), Math.abs(a.dy - (center?.dy ?? 0))) <= 2.5),
    )
    .sort((a, b) => b.dx - a.dx)[0]
  if (qb) roles.set(qb.id, 'QB')
  // The line: the five on the line nearest the ball, side to side.
  const line = snapAligns
    .filter((a) => a !== qb && a.dx > -2.6 && Math.abs(a.dy) < 6.5)
    .sort((a, b) => Math.abs(a.dy) - Math.abs(b.dy))
    .slice(0, 5)
  for (const a of line) roles.set(a.id, 'OL')
  const lineSpan = line.length
    ? { min: Math.min(...line.map((a) => a.dy)), max: Math.max(...line.map((a) => a.dy)) }
    : { min: -4, max: 4 }
  for (const a of snapAligns) {
    if (roles.has(a.id)) continue
    const inBox = a.dy >= lineSpan.min - 3 && a.dy <= lineSpan.max + 3
    if (a.dx <= -2.5 && inBox) roles.set(a.id, 'RB')
    else if (a.dx > -2.5 && inBox) roles.set(a.id, 'TE')
    else roles.set(a.id, 'WR')
  }
  return roles
}

function backfieldOf(
  qb: { dx: number } | undefined,
  backs: readonly { dx: number; dy: number }[],
): AutoChart['backfield'] {
  if (qb == null || qb.dx > -2.5) return 'under center'
  return backs.some((b) => Math.abs(b.dy) < 1.5 && b.dx < qb.dx - 1) ? 'pistol' : 'gun'
}

function formationName(
  backfield: AutoChart['backfield'],
  count: AutoChart['count'],
  backs: readonly { dx: number; dy: number }[],
  tes: number,
): string {
  const lead = backfield === 'gun' ? 'Gun' : backfield === 'pistol' ? 'Pistol' : 'Under center'
  const strong: Side = count.left > count.right ? 'left' : 'right'
  const many = Math.max(count.left, count.right)
  const few = Math.min(count.left, count.right)
  let set: string
  if (backs.length === 0) set = `Empty ${many}x${few}`
  else if (many === 3 && few <= 1) set = `Trips ${strong === 'left' ? 'Left' : 'Right'}`
  else if (many === 4) set = `Quads ${strong === 'left' ? 'Left' : 'Right'}`
  else if (many === few) set = `${many}x${few}`
  else set = `${many}x${few} ${strong === 'left' ? 'Left' : 'Right'}`
  if (backfield === 'under center' && backs.length >= 2) {
    const stacked = backs.filter((b) => Math.abs(b.dy) < 1.5).length >= 2
    set = stacked ? `I ${set}` : `Split backs ${set}`
  }
  if (tes >= 2 && many <= 2) set = `${set} (${tes} TE)`
  return `${lead} ${set}`
}

// ---------------------------------------------------------------------------------------------
// Routes.
// ---------------------------------------------------------------------------------------------

interface Leg {
  up: number
  out: number
}

/** A path in the receiver's own frame, from his snap spot: up downfield, out toward his sideline. */
function ownFrame(
  path: RelPath,
  side: Side,
  until: number,
): { t: number; up: number; out: number }[] {
  const s = side === 'left' ? 1 : -1
  const end = at(path, until)
  const out: { t: number; up: number; out: number }[] = []
  for (let i = 0; i <= end; i++) {
    out.push({ t: path.t[i]!, up: path.dx[i]! - path.dx[0]!, out: s * (path.dy[i]! - path.dy[0]!) })
  }
  return out
}

/** Split at the point farthest from the start–end chord: stem then break. */
function splitAtBreak(pts: readonly { up: number; out: number }[]): {
  stem: Leg
  brk: Leg
  bend: number
} {
  const a = pts[0]!
  const b = pts[pts.length - 1]!
  const cx = b.up - a.up
  const cy = b.out - a.out
  const len = Math.hypot(cx, cy) || 1
  let best = pts.length - 1
  let bend = 0
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]!
    const d = Math.abs((p.up - a.up) * cy - (p.out - a.out) * cx) / len
    if (d > bend) {
      bend = d
      best = i
    }
  }
  const m = pts[best]!
  return {
    stem: { up: m.up - a.up, out: m.out - a.out },
    brk: { up: b.up - m.up, out: b.out - m.out },
    bend,
  }
}

export function classifyRoute(
  pts: readonly { up: number; out: number }[],
  role: Role,
): { route: RouteLabel; confidence: number } {
  if (pts.length < 3) return { route: 'block', confidence: 0.2 }
  const maxUp = Math.max(...pts.map((p) => p.up))
  const last = pts[pts.length - 1]!
  const travelled = pts
    .slice(1)
    .reduce((s, p, i) => s + Math.hypot(p.up - pts[i]!.up, p.out - pts[i]!.out), 0)
  if (travelled < 2.5 || (maxUp < 1.5 && Math.abs(last.out) < 3)) {
    return { route: 'block', confidence: 0.7 }
  }
  // Came back toward the quarterback after getting deep: hitch, curl or comeback.
  const top = pts.reduce((a, p) => (p.up > a.up ? p : a), pts[0]!)
  if (maxUp >= 4 && maxUp - last.up >= 1 && Math.abs(last.out - top.out) < 4) {
    const conf = Math.min(0.9, 0.5 + (maxUp - last.up) / 4)
    if (maxUp >= 10 && last.out - top.out > 1) return { route: 'comeback', confidence: conf }
    return { route: maxUp < 8 ? 'hitch' : 'curl', confidence: conf }
  }
  const { stem, brk, bend } = splitAtBreak(pts)
  const breakLen = Math.hypot(brk.up, brk.out)
  const straight = bend < 1.5 || breakLen < 2
  const sure = (x: number) => Math.max(0.3, Math.min(0.95, x))

  if (role === 'RB' || role === 'QB') {
    if (maxUp > 8 && last.out > 2) return { route: 'wheel', confidence: sure(0.6 + bend / 10) }
    if (last.up < 1.5 && last.out > 4) return { route: 'swing', confidence: 0.7 }
    if (last.out > 3 && maxUp < 5) return { route: 'check-flat', confidence: 0.6 }
    if (last.out > 3 && maxUp < 7) return { route: 'flat', confidence: 0.55 }
  }
  if (straight) {
    if (maxUp >= 10)
      return {
        route: Math.abs(last.out) < 2 && role !== 'WR' ? 'seam' : 'go',
        confidence: sure(0.6 + maxUp / 40),
      }
    if (last.out > 3 && maxUp < 4) return { route: 'flat', confidence: 0.6 }
    if (last.out < -3 && maxUp < 4) return { route: 'drag', confidence: 0.6 }
    if (last.out < -2 && maxUp >= 3) return { route: 'slant', confidence: 0.55 }
    return { route: maxUp >= 8 ? 'go' : 'hitch', confidence: 0.35 }
  }
  const depth = stem.up
  const angle = Math.atan2(brk.up, brk.out) // 0 = straight out, π/2 = straight up
  const inward = brk.out < 0
  const backDown = brk.up < -0.5
  const c = sure(0.5 + bend / 8)
  if (depth < 4 && inward && brk.up > 0) return { route: 'slant', confidence: c }
  if (depth < 4 && !inward && Math.abs(brk.up) < Math.abs(brk.out))
    return { route: 'flat', confidence: c }
  if (depth < 3 && inward) return { route: 'drag', confidence: c }
  if (backDown && Math.abs(brk.out) < Math.abs(brk.up) * 1.5) {
    if (depth >= 10 && !inward) return { route: 'comeback', confidence: c }
    return { route: depth < 8 ? 'hitch' : 'curl', confidence: c }
  }
  if (backDown && !inward && depth >= 9) return { route: 'comeback', confidence: c }
  const flat = Math.abs(angle) < Math.PI / 5 || Math.abs(angle) > (Math.PI * 4) / 5
  if (flat) {
    if (inward) return { route: depth >= 9 ? 'dig' : depth >= 4 ? 'in' : 'drag', confidence: c }
    return { route: depth >= 7 ? 'out' : 'quick-out', confidence: c }
  }
  if (brk.up > 0) {
    if (role === 'RB' && !inward) return { route: 'wheel', confidence: c }
    if (depth >= 6) return { route: inward ? 'post' : 'corner', confidence: c }
    return { route: inward ? 'slant' : 'corner', confidence: c * 0.8 }
  }
  return { route: 'hitch', confidence: 0.3 }
}

// ---------------------------------------------------------------------------------------------
// The whole play.
// ---------------------------------------------------------------------------------------------

/** Seconds after the snap that a route is read over (most passes are out by then). */
export const ROUTE_SECONDS = 3

/** Above this lean, the play is a run. */
const RUN_LEAN = 0.2

/**
 * How far the second level came toward the line in the first 1.5 s after the snap, in yards
 * (negative when it dropped): the defenders 2.5 to 15 yards off the ball and within 12 yards of
 * it side to side. Null with none of them in view.
 */
export function defenseRead(tracks: TrackResult, snap: SnapSpot): number | null {
  const moves: number[] = []
  for (const p of tracks.players) {
    if (p.team !== 'defense' || p.mode === 'template' || p.points.length === 0) continue
    const first = p.points[0]!
    const dx0 = snap.direction * (first.x - snap.losX)
    if (dx0 <= 2.5 || dx0 >= 15 || Math.abs(first.y - snap.ballY) >= 12) continue
    const later = p.points.find((q) => q.t - tracks.t0 >= 1.5) ?? p.points.at(-1)!
    moves.push(-(snap.direction * (later.x - snap.losX) - dx0))
  }
  return moves.length > 0 ? moves.reduce((s, v) => s + v, 0) / moves.length : null
}

/** True when the median player moves under a yard in the 2 s after the snap: a snap set too early. */
export function stillAfterSnap(tracks: TrackResult): boolean {
  const moved = tracks.players
    .filter((p) => p.mode !== 'template' && p.points.length > 0)
    .map((p) => {
      const a = p.points[0]!
      const b = p.points.find((q) => q.t - tracks.t0 >= 2) ?? p.points.at(-1)!
      return Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y))
    })
    .sort((a, b) => a - b)
  if (moved.length === 0) return false
  return moved[Math.floor(moved.length / 2)]! < 1
}

export function autoChart(tracks: TrackResult, snap: SnapSpot): AutoChart | null {
  const paths = relPaths(tracks, snap)
  if (paths.length < 7) return null
  const aligns = paths.map((p) => ({ id: p.id, dx: p.dx[0]!, dy: p.dy[0]! }))
  const roles = assignRoles(aligns)
  const byRole = (r: Role) => aligns.filter((a) => roles.get(a.id) === r)
  const qb = byRole('QB')[0]
  const backs = byRole('RB')
  const tes = byRole('TE')
  const receivers = [...byRole('WR'), ...tes]
  const count = {
    left: receivers.filter((a) => a.dy >= 0).length,
    right: receivers.filter((a) => a.dy < 0).length,
  }
  const backfield = backfieldOf(qb, backs)
  const strength: AutoChart['strength'] =
    count.left === count.right ? 'balanced' : count.left > count.right ? 'left' : 'right'
  const notes: string[] = []

  const players: ChartedPlayer[] = paths.map((p) => {
    const role = roles.get(p.id) ?? 'WR'
    const align = { dx: p.dx[0]!, dy: p.dy[0]! }
    let side = sideOf(align.dy)
    const player: ChartedPlayer = { id: p.id, role, side, align }
    if (role === 'WR' || role === 'TE' || role === 'RB') {
      if (role === 'RB') {
        // A back's "outside" is whichever way he releases.
        const j = at(p, 1.2)
        side = sideOf(p.dy[j]! - align.dy + align.dy * 0.01)
        player.side = side
      }
      const r = classifyRoute(ownFrame(p, side, ROUTE_SECONDS), role)
      player.route = r.route
      player.routeConfidence = r.confidence
    }
    return player
  })

  // Run or pass.
  const line = paths.filter((p) => roles.get(p.id) === 'OL')
  const lineStep =
    line.length > 0 ? line.reduce((s, p) => s + (p.dx[at(p, 1)]! - p.dx[0]!), 0) / line.length : 0
  const qbPath = paths.find((p) => roles.get(p.id) === 'QB')
  const qbDrop = qbPath ? qbPath.dx[0]! - Math.min(...qbPath.dx.slice(0, at(qbPath, 2) + 1)) : 0
  const crossing = paths
    .filter((p) => roles.get(p.id) === 'RB' || roles.get(p.id) === 'QB')
    .map((p) => ({ p, i: p.dx.findIndex((x, k) => x > 0.5 && p.t[k]! < 2.5) }))
    .filter((c) => c.i >= 0)
    .sort((a, b) => a.p.t[a.i]! - b.p.t[b.i]!)[0]
  const deepRoutes = players.filter(
    (p) => (p.role === 'WR' || p.role === 'TE') && p.route && p.route !== 'block',
  ).length
  let pass = 0
  let run = 0
  if (qbDrop > 2) pass += 1 + Math.min(1, (qbDrop - 2) / 4)
  if (lineStep < -0.4) pass += 1
  if (lineStep > 0.4) run += 1 + Math.min(1, lineStep)
  if (crossing) run += 1.5
  pass += Math.min(1.5, deepRoutes / 2)
  const blockers = players.filter(
    (p) => (p.role === 'WR' || p.role === 'TE') && p.route === 'block',
  ).length
  run += Math.min(1, blockers / 2)
  notes.push(
    `Line ${lineStep >= 0 ? 'fired forward' : 'stepped back'} ${Math.abs(lineStep).toFixed(1)} yd, quarterback dropped ${qbDrop.toFixed(1)} yd, ${deepRoutes} receivers ran routes.`,
  )

  // The offense's own look leans one way; the defense's read and the quarterback settle it. On
  // 54 real high school plays the offense's look alone was right 61% of the time (it called most
  // runs a pass, since receivers run off their man on a run too); with these two added, 81%.
  const vote = run === pass ? 0 : run > pass ? 0.5 : -0.5
  const read = defenseRead(tracks, snap)
  // Only a step forward counts: a quarterback steps back to hand off too.
  const qbForward = qbPath ? Math.max(0, qbPath.dx[at(qbPath, 1.5)]! - qbPath.dx[0]!) : 0
  const lean = (read ?? 0) + 0.5 * qbForward + vote
  const isRun = lean > RUN_LEAN
  const still = stillAfterSnap(tracks)
  let playTypeConfidence = Math.min(1, Math.abs(lean - RUN_LEAN) / 1.5)
  if (read != null) {
    notes.push(
      `The second level ${read >= 0 ? 'came downhill' : 'dropped'} ${Math.abs(read).toFixed(1)} yd in the first 1.5 s.`,
    )
  }
  if (still) {
    playTypeConfidence = 0
    notes.push(
      'The players barely move in the 2 seconds after the snap, so the snap may be set too early. Run or pass is a guess.',
    )
  }

  let playType: PlayType
  if (isRun) {
    const carrier = crossing?.p
    const y = carrier ? carrier.dy[crossing.i]! : 0
    const dir: Side = sideOf(y)
    playType = `${Math.abs(y) > 4 ? 'outside' : 'inside'} run ${dir}` as PlayType
  } else {
    const screen =
      players.some((p) => p.route === 'swing' || (p.route === 'flat' && p.role !== 'RB')) &&
      lineStep > 0.6
    if (screen) playType = 'screen'
    else if (crossing && qbDrop > 3) playType = 'play action'
    else playType = qbDrop >= 4.5 || deepRoutes >= 3 ? 'dropback pass' : 'quick pass'
  }

  return {
    formation: formationName(backfield, count, backs, tes.length),
    personnel: `${backs.length}${tes.length}`,
    backfield,
    count,
    strength,
    playType,
    playTypeConfidence,
    ...(isRun && crossing ? { carrierId: crossing.p.id } : {}),
    players,
    notes,
  }
}

/** A coach's fix to one label, kept for tuning the rules. */
export interface ChartCorrection {
  /**
   * `kick` holds none, kickoff, punt or field goal; `snap` holds right or wrong; `yardLine` the
   * line of scrimmage, 0 to 100 from the offense's own goal line.
   */
  field: 'formation' | 'playType' | 'route' | 'kick' | 'snap' | 'yardLine'
  /** The player's track id, for a route. */
  id?: string
  auto: string
  coach: string
}

/** Field yards for a ball-relative spot, for drawing labels on the film. */
export function fieldPoint(snap: SnapSpot, rel: { dx: number; dy: number }): Point {
  return { x: snap.losX + snap.direction * rel.dx, y: snap.ballY + snap.direction * rel.dy }
}
