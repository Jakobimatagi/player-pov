import { linemenAt, offenseAt, QB_START, type Snap } from './engine'
import { FIELD_W, type Pt } from './field'
import { ROUTES, type Runner } from './plays'

/**
 * Where the route names sit before the snap: behind the line of scrimmage, next to the
 * player who runs the route, so the defense stays in plain sight. Everything here is in
 * field yards (x across, d downfield), so it can be checked without drawing.
 */

/** The deepest the field shows behind the line. Field.tsx draws to here. */
export const FIELD_BOTTOM = -12

/** A box in field yards: x and d are its center, w and h its full size. */
export interface Box {
  x: number
  d: number
  w: number
  h: number
}

export interface Pill extends Box {
  /** Index into snap.offense. */
  i: number
  /** The read number, or C for the check down. */
  tag: string
  route: string
  /** Text scale for the pill's words; under the field's own only on a crowded phone. */
  size: number
  /** Where the player stands, for a short line to the pill when it sits a step away. */
  player: Pt
  /** The point on the pill's edge closest to the player. */
  near: Pt
  /** True when the pill sits away from its player and needs that short line. */
  lead: boolean
}

/** Shorter names for the long ones, so a pill fits beside its player on a phone. */
const SHORT: Partial<Record<string, string>> = {
  'shallow cross': 'shallow',
  'mesh cross': 'mesh',
}

const ROUTE_SHORT = (runner: Runner): string => {
  const say = ROUTES[runner.route].say.replace(/ route$/, '')
  const short = SHORT[say] ?? say
  return short.charAt(0).toUpperCase() + short.slice(1)
}

/** Depth of a route's break, or of its end for a straight route that settles. */
function routeDepth(runner: Runner): number | null {
  const first = runner.points[0]
  if (first == null) return null
  if (runner.points.length > 1 || runner.stop) return Math.round(first.d)
  return null
}

/**
 * The read number, the route and how deep it breaks. The pill sits next to its player, whose
 * dot already shows his letter, so the letter is left off to keep the pill short on a phone.
 * A route that breaks at or behind the line, like a swing, shows no depth.
 */
export function pillText(snap: Snap, i: number): { tag: string; route: string } {
  const runner = snap.offense[i] as Runner
  const n = snap.eligible.indexOf(i)
  const depth = routeDepth(runner)
  return {
    tag: runner.slot === 'RB' ? 'C' : String(n + 1),
    route: `${ROUTE_SHORT(runner)}${depth != null && depth > 0 ? ` ${depth}` : ''}`,
  }
}

/** The gold Snap button under the quarterback, in field yards. Field.tsx draws it from this. */
export function snapFace(at: Pt, k: number): Box {
  const w = 11 * k
  const h = 3.2 * k
  const d = Math.max(at.d - 1.4 * k - h / 2 - 0.6, FIELD_BOTTOM + h / 2 + 0.4)
  return { x: at.x, d, w, h }
}

/** A pill's size for its text at text scale k, with room to spare for a wide font. */
export function pillSize(text: string, k: number): { w: number; h: number } {
  return { w: (text.length * 0.58 + 0.9) * k, h: 1.9 * k }
}

/** Pills stay this far below the line of scrimmage. */
const TOP_LIMIT = -0.3
const PILL_GAP = 0.3
const KEEP_CLEAR = 0.25
const STEP_X = 0.5
const STEP_D = 0.25

function overlaps(a: Box, b: Box, gap: number): boolean {
  return Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap && Math.abs(a.d - b.d) < (a.h + b.h) / 2 + gap
}

function nearestOn(box: Box, p: Pt): Pt {
  return {
    x: Math.min(box.x + box.w / 2, Math.max(box.x - box.w / 2, p.x)),
    d: Math.min(box.d + box.h / 2, Math.max(box.d - box.h / 2, p.d)),
  }
}

interface Want {
  i: number
  tag: string
  route: string
  player: Pt
  w: number
  h: number
}

/** How far a pill at this spot is from its player, with a nudge toward sitting right below him. */
function cost(want: Want, box: Box): number {
  const near = nearestOn(box, want.player)
  return (
    Math.hypot(near.x - want.player.x, near.d - want.player.d) +
    0.08 * Math.abs(box.x - want.player.x)
  )
}

/** True when the segment a to b passes through the box grown by gap on every side. */
function crosses(a: Pt, b: Pt, box: Box, gap: number): boolean {
  let lo = 0
  let hi = 1
  const span: [number, number, number, number][] = [
    [a.x, b.x - a.x, box.x - box.w / 2 - gap, box.x + box.w / 2 + gap],
    [a.d, b.d - a.d, box.d - box.h / 2 - gap, box.d + box.h / 2 + gap],
  ]
  for (const [from, step, min, max] of span) {
    if (Math.abs(step) < 1e-9) {
      if (from <= min || from >= max) return false
      continue
    }
    let t0 = (min - from) / step
    let t1 = (max - from) / step
    if (t0 > t1) [t0, t1] = [t1, t0]
    lo = Math.max(lo, t0)
    hi = Math.min(hi, t1)
    if (lo >= hi) return false
  }
  return true
}

interface Placed {
  i: number
  box: Box
  /** The short line from the player to his pill, when there is one. */
  lead: [Pt, Pt] | null
}

/** A pill this far from its player gets a short line to him. */
const leadFrom = (radius: number) => radius + 0.9

interface Obstacle extends Box {
  /** The offense index of the player this is, or -1. */
  owner: number
}

interface Spot extends Placed {
  cost: number
}

/**
 * Every spot a pill could take that clears the line, the players, the quarterback and the
 * Snap button, best first. Other pills are checked later, as they are placed.
 */
function spots(want: Want, obstacles: readonly Obstacle[], radius: number): Spot[] {
  const { w, h, player } = want
  const minX = w / 2 + 0.4
  const maxX = FIELD_W - w / 2 - 0.4
  const reach = w / 2 + radius + 8
  const seen = new Set<number>()
  const out: Spot[] = []
  for (let dx = -reach; dx <= reach + 1e-9; dx += STEP_X) {
    const x = Math.min(maxX, Math.max(minX, player.x + dx))
    const key = Math.round(x * 100)
    if (seen.has(key)) continue
    seen.add(key)
    for (let top = TOP_LIMIT; top - h >= FIELD_BOTTOM + 0.3 - 1e-9; top -= STEP_D) {
      const box = { x, d: top - h / 2, w, h }
      if (obstacles.some((b) => overlaps(box, b, KEEP_CLEAR))) continue
      const near = nearestOn(box, player)
      const lead: [Pt, Pt] | null =
        Math.hypot(near.x - player.x, near.d - player.d) > leadFrom(radius) ? [player, near] : null
      if (
        lead != null &&
        obstacles.some((b) => b.owner !== want.i && crosses(lead[0], lead[1], b, 0.1))
      )
        continue
      out.push({ i: want.i, box, lead, cost: cost(want, box) })
    }
  }
  return out.sort((p, q) => p.cost - q.cost)
}

/** The best spot that also clears the pills already placed and their lines. */
function place(options: readonly Spot[], placed: readonly Placed[]): Spot | null {
  return (
    options.find(
      ({ box, lead }) =>
        !placed.some(
          (p) =>
            overlaps(box, p.box, PILL_GAP) ||
            (p.lead != null && crosses(p.lead[0], p.lead[1], box, 0.1)) ||
            (lead != null && crosses(lead[0], lead[1], p.box, 0.1)),
        ),
    ) ?? null
  )
}

/**
 * Places the pills greedily, outside receivers first. If someone is crowded out, tries every
 * order and keeps the closest fit.
 */
function layout(wants: readonly Want[], options: ReadonlyMap<number, Spot[]>): Placed[] | null {
  const greedy: Placed[] = []
  for (const want of wants) {
    const next = place(options.get(want.i) ?? [], greedy)
    if (next == null) break
    greedy.push(next)
  }
  if (greedy.length === wants.length) return greedy

  let best: Placed[] | null = null
  let bestTotal = Infinity
  const walk = (placed: Placed[], total: number, left: readonly Want[]) => {
    if (total >= bestTotal) return
    if (left.length === 0) {
      best = placed
      bestTotal = total
      return
    }
    left.forEach((want, k) => {
      const next = place(options.get(want.i) ?? [], placed)
      if (next == null) return
      walk([...placed, next], total + next.cost, [...left.slice(0, k), ...left.slice(k + 1)])
    })
  }
  walk([], 0, wants)
  return best
}

/** Everything a pill must not cover before the snap: the line, the quarterback, the players and the Snap button. */
export function presnapObstacles(snap: Snap, k: number, radius: number): Obstacle[] {
  const line = linemenAt(0).map((p) => ({ x: p.x, d: p.d, w: 1.4, h: 1, owner: -1 }))
  const players = snap.offense.map((_, i) => {
    const at = offenseAt(snap, i, 0)
    return { x: at.x, d: at.d, w: 2 * radius, h: 2 * radius, owner: i }
  })
  const qb = { x: QB_START.x, d: QB_START.d, w: 2 * radius, h: 2 * radius, owner: -1 }
  return [...line, ...players, qb, { ...snapFace(QB_START, k), owner: -1 }]
}

/** One try at laying the pills out, with the pills' words at text scale size. */
function layoutAt(snap: Snap, k: number, size: number): Pill[] | null {
  const radius = Math.min(k, 1.3)
  const center = FIELD_W / 2
  const wants: Want[] = snap.offense
    .map((runner, i) => ({ runner, i }))
    .filter(({ runner }) => !(runner.slot === 'RB' && snap.backIn))
    .map(({ i }) => {
      const { tag, route } = pillText(snap, i)
      return { i, tag, route, player: offenseAt(snap, i, 0), ...pillSize(`${tag} ${route}`, size) }
    })
    .sort((a, b) => Math.abs(b.player.x - center) - Math.abs(a.player.x - center))
  const obstacles = presnapObstacles(snap, k, radius)
  const options = new Map(wants.map((want) => [want.i, spots(want, obstacles, radius)]))
  const found = layout(wants, options)
  if (found == null) return null
  const byIndex = new Map(found.map((p) => [p.i, p]))
  return wants.map((want) => {
    const { box, lead } = byIndex.get(want.i) as Placed
    return {
      ...box,
      i: want.i,
      tag: want.tag,
      route: want.route,
      size,
      player: want.player,
      near: nearestOn(box, want.player),
      lead: lead != null,
    }
  })
}

/** The smallest the pills' words get when a phone is too crowded for them at full size. */
export const MIN_PILL_SHRINK = 0.85

/**
 * Lays out one pill per route at the field's text scale k. Outside receivers go first; if that
 * crowds someone out, every order is tried and the closest fit wins. On a crowded phone the
 * words come down a step at a time, never below MIN_PILL_SHRINK of full size. Returns null
 * only if nothing fits, which the tests rule out for every play.
 */
export function pillLayout(snap: Snap, k: number): Pill[] | null {
  for (let size = k; size >= Math.max(1, k * MIN_PILL_SHRINK) - 1e-9; size -= 0.05) {
    const pills = layoutAt(snap, k, Math.round(size * 100) / 100)
    if (pills != null) return pills
  }
  return null
}
