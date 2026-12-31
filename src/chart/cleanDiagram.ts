/**
 * The Clean view of a charted play: the tracked play redrawn as a play diagram, in the same
 * look and format as the play drawing page, so a coach can open it there and redraw it.
 *
 * - Everyone stands where he lined up at the snap; the defense and the offensive line are
 *   drawn at their alignment only.
 * - On a pass, each receiver's and back's route is his tracked path, untangled where the
 *   tracker swapped two players and cut down to its stem and breaks. A back or tight end who
 *   stayed in to block gets a short T-cap.
 * - On a run, the ball carrier's path is drawn the same way, and every other receiver and back
 *   gets a T-cap to the defender he met (or to where he went, when he met no one).
 *
 * The raw tracks are never changed: this is built from them each time. Pure.
 */
import { FIELD_WIDTH } from '../play/coords'
import { LOS_Y, VIEW_YARDS } from '../diagram/geometry'
import { spotDefaults } from '../diagram/presets'
import type { Diagram, DLine, DPlayer, LineType, Pt } from '../diagram/types'
import { ROUTE_SECONDS, type AutoChart, type ChartedPlayer } from '../vision/autoChart'
import { defenseRoles } from '../vision/defenseRoles'
import type { SnapSpot } from '../vision/seed'
import type { IdentityTrack, TrackResult } from '../vision/track'
import { untangle } from '../vision/untangle'

/** Ball-relative yards: dx downfield, dy toward the offense's left. */
export interface Rel {
  t: number
  dx: number
  dy: number
}

export const isRun = (playType: string): boolean => playType.includes('run')

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const toPt = (r: { dx: number; dy: number }): Pt => ({
  x: clamp01(0.5 - r.dy / FIELD_WIDTH),
  y: clamp01(LOS_Y - r.dx / VIEW_YARDS),
})

function relOf(p: IdentityTrack, snap: SnapSpot, t0: number): Rel[] {
  return p.points.map((q) => ({
    t: q.t - t0,
    dx: snap.direction * (q.x - snap.losX),
    dy: snap.direction * (q.y - snap.ballY),
  }))
}

/** Distance from a point to the segment a–b. */
function segDist(p: Rel, a: Rel, b: Rel): number {
  const vx = b.dx - a.dx
  const vy = b.dy - a.dy
  const l2 = vx * vx + vy * vy
  const k = l2 ? Math.max(0, Math.min(1, ((p.dx - a.dx) * vx + (p.dy - a.dy) * vy) / l2)) : 0
  return Math.hypot(p.dx - (a.dx + vx * k), p.dy - (a.dy + vy * k))
}

/** Ramer–Douglas–Peucker: the fewest points that stay within `tol` yards of the path. */
export function simplify(path: readonly Rel[], tol: number): Rel[] {
  if (path.length <= 2) return [...path]
  let worst = 0
  let at = 0
  for (let i = 1; i < path.length - 1; i++) {
    const d = segDist(path[i]!, path[0]!, path[path.length - 1]!)
    if (d > worst) {
      worst = d
      at = i
    }
  }
  if (worst <= tol) return [path[0]!, path[path.length - 1]!]
  const left = simplify(path.slice(0, at + 1), tol)
  const right = simplify(path.slice(at), tol)
  return [...left.slice(0, -1), ...right]
}

/**
 * A route or a carrier's path as a few clean legs: smoothed over three frames, cut to its
 * stem and breaks, and at most `legs` legs long.
 */
export function cleanPath(path: readonly Rel[], until: number, legs = 3): Rel[] {
  const within = path.filter((p) => p.t <= until)
  if (within.length < 2) return [...within]
  const smooth = within.map((p, i) => {
    const near = within.slice(Math.max(0, i - 1), i + 2)
    return {
      t: p.t,
      dx: near.reduce((s, q) => s + q.dx, 0) / near.length,
      dy: near.reduce((s, q) => s + q.dy, 0) / near.length,
    }
  })
  // Start exactly at the alignment and end where he got to.
  smooth[0] = within[0]!
  smooth[smooth.length - 1] = within[within.length - 1]!
  let tol = 0.8
  let out = simplify(smooth, tol)
  while (out.length - 1 > legs && tol < 4) {
    tol += 0.4
    out = simplify(smooth, tol)
  }
  return out
}

const OL_SLOTS = ['lt', 'lg', 'c', 'rg', 'rt']

/** Diagram slots for the offense, so tokens get the play drawing page's colours and labels. */
function offenseSlots(players: readonly ChartedPlayer[]): Map<string, string> {
  const slots = new Map<string, string>()
  const by = (role: ChartedPlayer['role']) => players.filter((p) => p.role === role)
  by('OL')
    .sort((a, b) => b.align.dy - a.align.dy)
    .forEach((p, i) => slots.set(p.id, OL_SLOTS[i] ?? `ol${i}`))
  by('QB').forEach((p, i) => slots.set(p.id, i === 0 ? 'qb' : 'rb'))
  by('RB')
    .sort((a, b) => a.align.dx - b.align.dx)
    .forEach((p, i) => slots.set(p.id, i === 0 ? 'rb' : 'fb'))
  by('TE').forEach((p, i) => slots.set(p.id, i === 0 ? 'y' : 't'))
  const wr = by('WR').sort((a, b) => b.align.dy - a.align.dy)
  // Widest on the left is X, widest on the right Z, the slots H then S.
  const rest = ['h', 's']
  wr.forEach((p, i) => {
    const slot = i === 0 ? 'x' : i === wr.length - 1 ? 'z' : (rest.shift() ?? `w${i}`)
    slots.set(p.id, slot)
  })
  return slots
}

const DEF_SLOTS: Record<string, string[]> = {
  DE: ['de1', 'de2'],
  DT: ['dt1', 'dt2'],
  NT: ['nt'],
  LB: ['w', 'm', 's', 'n'],
  CB: ['cb1', 'cb2'],
  S: ['fs', 'ss'],
}
const DEF_LABEL: Record<string, string> = {
  w: 'W',
  m: 'M',
  s: 'S',
  n: 'N',
  fs: 'FS',
  ss: 'SS',
}

export function cleanDiagram(
  tracks: TrackResult,
  snap: SnapSpot,
  chart: AutoChart,
  /** The play type to draw: the coach's correction over what was found. */
  playType: AutoChart['playType'] = chart.playType,
): Diagram {
  const { tracks: fixed } = untangle(tracks)
  const rel = new Map(fixed.players.map((p) => [p.id, relOf(p, snap, fixed.t0)]))
  const players: DPlayer[] = []
  const lines: DLine[] = []
  const tokenOf = new Map<string, string>()
  const add = (
    trackId: string,
    side: 'offense' | 'defense',
    slot: string,
    at: { dx: number; dy: number },
    label?: string,
  ) => {
    const id = `p${players.length + 1}`
    const d = spotDefaults(side, slot)
    const text = label ?? d.label
    players.push({
      id,
      shape: 'circle',
      color: d.color,
      fillStyle: 'solid',
      side,
      slot,
      ...toPt(at),
      ...(text != null ? { label: text } : {}),
      ...(side === 'offense' && slot === 'c' ? { square: true } : {}),
    })
    tokenOf.set(trackId, id)
  }
  const line = (trackId: string, type: LineType, path: readonly { dx: number; dy: number }[]) => {
    const playerId = tokenOf.get(trackId)
    const token = players.find((p) => p.id === playerId)
    if (!token || path.length < 2) return
    const points = path.slice(1).map(toPt)
    const end = points[points.length - 1]!
    // Too short to draw: the play drawing page draws nothing under a token's width.
    if (Math.hypot(end.x - token.x, end.y - token.y) < 0.02) return
    lines.push({ id: `l${lines.length + 1}`, playerId: token.id, type, points, color: token.color })
  }

  // Offense at its alignment.
  const slots = offenseSlots(chart.players)
  for (const p of chart.players) add(p.id, 'offense', slots.get(p.id) ?? 'h', p.align)

  // Defense at its alignment, named by where it lined up.
  const defense = fixed.players
    .filter((p) => p.team === 'defense' && p.points.length)
    .map((p) => ({ id: p.id, dx: rel.get(p.id)![0]!.dx, dy: rel.get(p.id)![0]!.dy }))
  const inside = chart.players
    .filter((p) => p.role === 'OL' || p.role === 'TE')
    .map((p) => p.align.dy)
  const roles = defenseRoles(defense, inside)
  const used: Record<string, number> = {}
  for (const d of [...defense].sort((a, b) => b.dy - a.dy)) {
    const pos = roles.get(d.id)?.position ?? 'LB'
    const names = DEF_SLOTS[pos] ?? ['m']
    const k = used[pos] ?? 0
    used[pos] = k + 1
    const slot = names[k] ?? `${pos.toLowerCase()}${k + 1}`
    add(d.id, 'defense', slot, d, DEF_LABEL[slot] ?? pos)
  }

  const run = isRun(playType)
  const skill = chart.players.filter((p) => p.role !== 'OL')
  for (const p of skill) {
    const path = rel.get(p.id) ?? []
    if (path.length < 2) continue
    if (run) {
      if (p.id === chart.carrierId) {
        line(p.id, 'route', cleanPath(path, ROUTE_SECONDS))
        continue
      }
      if (p.role === 'QB') continue
      line(p.id, 'block', [path[0]!, blockSpot(path, defense, rel)])
      continue
    }
    if (p.role === 'QB') continue
    if (p.route == null || p.route === 'block') {
      // Stayed in to protect: a short cap toward the line.
      if (p.role !== 'WR')
        line(p.id, 'block', [path[0]!, { dx: path[0]!.dx + 1.5, dy: path[0]!.dy }])
      continue
    }
    line(p.id, 'route', cleanPath(path, ROUTE_SECONDS + 0.5))
  }
  return { formation: chart.formation, players, lines, notes: [] }
}

/**
 * Where a blocker's block lands: his spot when he came nearest a defender in the first two
 * seconds (under 2 yards), or where he was at 1.5 seconds when he met no one.
 */
export function blockSpot(
  path: readonly Rel[],
  defense: readonly { id: string }[],
  rel: ReadonlyMap<string, readonly Rel[]>,
): { dx: number; dy: number } {
  let best: { d: number; at: Rel } | null = null
  for (const q of path) {
    if (q.t < 0.3 || q.t > 2) continue
    for (const d of defense) {
      const dp = rel.get(d.id)
      if (!dp) continue
      const r = dp.find((x) => Math.abs(x.t - q.t) < 0.06)
      if (!r) continue
      const gap = Math.hypot(r.dx - q.dx, r.dy - q.dy)
      if (gap < 2 && (!best || gap < best.d)) best = { d: gap, at: q }
    }
  }
  if (best) return best.at
  return path.find((q) => q.t >= 1.5) ?? path[path.length - 1]!
}
