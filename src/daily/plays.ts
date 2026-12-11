import { CENTER, FIELD_W, type Pt } from './field'

export type Slot = 'X' | 'H' | 'Y' | 'Z' | 'RB'

/** Points along a route, relative to where the receiver lines up: [toward the sideline, depth]. */
type Leg = readonly [number, number]

interface RouteDef {
  legs: readonly Leg[]
  /** The receiver settles at the last point instead of running on. */
  stop?: boolean
  say: string
}

export const ROUTES = {
  go: { legs: [[0, 40]], say: 'go route' },
  fade: {
    legs: [
      [0.5, 3],
      [3, 40],
    ],
    say: 'fade',
  },
  slant: {
    legs: [
      [0, 2.5],
      [-14, 14],
    ],
    say: 'slant',
  },
  hitch: {
    legs: [
      [0, 5.5],
      [-0.8, 4.6],
    ],
    stop: true,
    say: 'hitch',
  },
  curl: {
    legs: [
      [0, 11],
      [-1.5, 9.6],
    ],
    stop: true,
    say: 'curl',
  },
  stick: {
    legs: [
      [0, 6],
      [-1, 5.4],
    ],
    stop: true,
    say: 'stick',
  },
  out: {
    legs: [
      [0, 6],
      [14, 6.5],
    ],
    say: 'out',
  },
  deepOut: {
    legs: [
      [0, 12],
      [14, 11.5],
    ],
    say: 'deep out',
  },
  dig: {
    legs: [
      [0, 12],
      [-1, 12.5],
      [-28, 12.5],
    ],
    say: 'dig',
  },
  corner: {
    legs: [
      [0, 11],
      [9, 21],
      [14, 30],
    ],
    say: 'corner',
  },
  post: {
    legs: [
      [0, 11],
      [-8, 22],
      [-13, 32],
    ],
    say: 'post',
  },
  flat: {
    legs: [
      [2, 1.5],
      [10, 3],
      [20, 3.5],
    ],
    say: 'flat',
  },
  seam: {
    legs: [
      [0, 4],
      [-2, 12],
      [-7, 40],
    ],
    say: 'seam',
  },
  shallow: {
    legs: [
      [-1, 2],
      [-14, 3.5],
      [-32, 4.5],
    ],
    say: 'shallow cross',
  },
  check: {
    legs: [
      [3, 1.5],
      [9, 3.5],
      [16, 4.5],
    ],
    say: 'check down',
  },
  swing: {
    legs: [
      [4, -0.5],
      [10, 1],
      [18, 2.5],
    ],
    say: 'swing',
  },
  cross: {
    legs: [
      [-1, 3],
      [-12, 6],
      [-32, 7],
    ],
    say: 'mesh cross',
  },
  snag: {
    legs: [
      [0, 4],
      [-2.5, 6],
    ],
    stop: true,
    say: 'snag',
  },
  in: {
    legs: [
      [0, 5.5],
      [-1, 6],
      [-24, 6],
    ],
    say: 'in',
  },
  deepCross: {
    legs: [
      [0, 6],
      [-10, 13],
      [-36, 15],
    ],
    say: 'deep cross',
  },
} satisfies Record<string, RouteDef>

export type RouteName = keyof typeof ROUTES

const FORMATIONS = {
  doubles: {
    X: { x: 5, d: -0.5 },
    H: { x: 16, d: -1.2 },
    Y: { x: 37.3, d: -1.2 },
    Z: { x: 48.3, d: -0.5 },
    RB: { x: CENTER + 2.5, d: -5 },
  },
  trips: {
    X: { x: 5, d: -0.5 },
    H: { x: 35, d: -1.2 },
    Y: { x: 40.5, d: -1.2 },
    Z: { x: 48.3, d: -0.5 },
    RB: { x: CENTER - 2.5, d: -5 },
  },
  bunch: {
    X: { x: 5, d: -0.5 },
    H: { x: 36.4, d: -1.8 },
    Y: { x: 39.2, d: -0.5 },
    Z: { x: 42, d: -1.8 },
    RB: { x: CENTER - 2.5, d: -5 },
  },
} satisfies Record<string, Record<Slot, Pt>>

export interface Concept {
  id: string
  name: string
  formation: keyof typeof FORMATIONS
  routes: Record<Slot, RouteName>
  /** Which way the back releases, drawn for the right-handed version. */
  rbDir: 1 | -1
}

/** Drawn with the strength to the right; a snap can mirror it. */
export const CONCEPTS: readonly Concept[] = [
  {
    id: 'smash',
    name: 'Smash',
    formation: 'doubles',
    routes: { X: 'hitch', H: 'corner', Y: 'corner', Z: 'hitch', RB: 'check' },
    rbDir: 1,
  },
  {
    id: 'stick',
    name: 'Stick',
    formation: 'trips',
    routes: { X: 'slant', H: 'stick', Y: 'flat', Z: 'go', RB: 'swing' },
    rbDir: -1,
  },
  {
    id: 'flood',
    name: 'Flood',
    formation: 'trips',
    routes: { X: 'post', H: 'flat', Y: 'deepOut', Z: 'go', RB: 'check' },
    rbDir: -1,
  },
  {
    id: 'drive',
    name: 'Drive',
    formation: 'doubles',
    routes: { X: 'curl', H: 'shallow', Y: 'dig', Z: 'go', RB: 'swing' },
    rbDir: 1,
  },
  {
    id: 'verts',
    name: 'Four verticals',
    formation: 'doubles',
    routes: { X: 'go', H: 'seam', Y: 'seam', Z: 'go', RB: 'check' },
    rbDir: 1,
  },
  {
    id: 'curl-flat',
    name: 'Curl flat',
    formation: 'doubles',
    routes: { X: 'curl', H: 'flat', Y: 'flat', Z: 'curl', RB: 'check' },
    rbDir: 1,
  },
  {
    id: 'slant-flat',
    name: 'Slant flat',
    formation: 'doubles',
    routes: { X: 'slant', H: 'flat', Y: 'flat', Z: 'slant', RB: 'check' },
    rbDir: -1,
  },
  {
    id: 'mesh',
    name: 'Mesh',
    formation: 'doubles',
    routes: { X: 'go', H: 'shallow', Y: 'cross', Z: 'corner', RB: 'swing' },
    rbDir: 1,
  },
  {
    id: 'dagger',
    name: 'Dagger',
    formation: 'doubles',
    routes: { X: 'hitch', H: 'flat', Y: 'seam', Z: 'dig', RB: 'check' },
    rbDir: -1,
  },
  {
    id: 'snag',
    name: 'Snag',
    formation: 'bunch',
    routes: { X: 'slant', H: 'flat', Y: 'corner', Z: 'snag', RB: 'check' },
    rbDir: -1,
  },
  {
    id: 'hitch-seam',
    name: 'Hitch seam',
    formation: 'doubles',
    routes: { X: 'hitch', H: 'seam', Y: 'seam', Z: 'hitch', RB: 'check' },
    rbDir: -1,
  },
  {
    id: 'levels',
    name: 'Levels',
    formation: 'trips',
    routes: { X: 'hitch', H: 'seam', Y: 'in', Z: 'dig', RB: 'swing' },
    rbDir: -1,
  },
  {
    id: 'y-cross',
    name: 'Y cross',
    formation: 'doubles',
    routes: { X: 'post', H: 'flat', Y: 'deepCross', Z: 'go', RB: 'check' },
    rbDir: 1,
  },
]

const SLOTS: readonly Slot[] = ['X', 'H', 'Y', 'Z', 'RB']

const SPEED: Record<Slot, number> = { X: 7.6, Z: 7.6, H: 7.4, Y: 7.2, RB: 7.0 }

/** One receiver's route, ready to run. */
export interface Runner {
  slot: Slot
  route: RouteName
  start: Pt
  points: Pt[]
  speed: number
  stop: boolean
  /** +1 when the receiver's outside is the offense's right. */
  side: 1 | -1
  /**
   * The route as run near the goal line: a yard inside the end line, a receiver who runs
   * out of room slides along it. Left out on an open field.
   */
  path?: Pt[]
  /** Yards into the route as drawn where he reaches the end line, and the same spot on path. */
  capFrom?: number
  pathFrom?: number
}

export function conceptById(id: string): Concept {
  const concept = CONCEPTS.find((item) => item.id === id) ?? CONCEPTS[0]
  if (concept == null) throw new Error('no concepts')
  return concept
}

const clampX = (x: number) => Math.min(FIELD_W - 2, Math.max(2, x))

/** How far inside the end line a receiver stays, so the catch is in bounds. */
export const END_LINE_ROOM = 1

/** Yards a route keeps going past its drawn end, so a receiver never runs out of path. */
const RUN_ON = 60

/**
 * Bend a route to the end line. Below the line it runs as drawn. A receiver who gets there
 * runs along it instead: the way the route was already heading if it was breaking across,
 * otherwise toward his own sideline, the back line fade. A route that comes back down
 * comes back from wherever he got to.
 */
export function capRoute(start: Pt, points: readonly Pt[], cap: number, side: 1 | -1): Pt[] {
  const out: Pt[] = []
  let from = start
  let cur = { ...start }
  for (const to of points) {
    const dx = to.x - from.x
    const dd = to.d - from.d
    const len = Math.hypot(dx, dd)
    const way = Math.abs(dx) > 0.3 * len ? Math.sign(dx) : side
    if (dd <= 0 || cur.d + dd <= cap) {
      cur = { x: clampX(cur.x + dx), d: Math.min(cap, cur.d + dd) }
    } else {
      const u = cur.d >= cap ? 0 : (cap - cur.d) / dd
      if (u > 0) {
        cur = { x: clampX(cur.x + dx * u), d: cap }
        out.push(cur)
      }
      cur = { x: clampX(cur.x + way * len * (1 - u)), d: cap }
    }
    out.push(cur)
    from = to
  }
  return out
}

export function buildOffense(concept: Concept, mirror: boolean, endLine?: number): Runner[] {
  const spots: Record<Slot, Pt> = FORMATIONS[concept.formation]
  return SLOTS.map((slot) => {
    const at = spots[slot]
    const start = { x: mirror ? FIELD_W - at.x : at.x, d: at.d }
    const outside: 1 | -1 =
      slot === 'RB' ? ((concept.rbDir * (mirror ? -1 : 1)) as 1 | -1) : start.x > CENTER ? 1 : -1
    const route = concept.routes[slot]
    const def: RouteDef = ROUTES[route]
    const points = def.legs.map(([lat, depth]) => ({
      x: clampX(start.x + lat * outside),
      d: start.d + depth,
    }))
    const stop = def.stop === true
    const runner: Runner = {
      slot,
      route,
      start,
      points,
      speed: SPEED[slot],
      stop,
      side: outside,
    }
    if (endLine == null) return runner
    const cap = endLine - END_LINE_ROOM
    const n = points.length
    const last = (points[n - 1] as Pt | undefined) ?? start
    const prev = n > 1 ? (points[n - 2] as Pt) : start
    const leg = Math.hypot(last.x - prev.x, last.d - prev.d) || 1
    const ux = (last.x - prev.x) / leg
    const ud = (last.d - prev.d) / leg
    const edge = ux > 0 ? FIELD_W - 2 : 2
    // Run on the same way, then straight up the sideline once it stops him going wider.
    const wide = ux === 0 ? Infinity : (edge - last.x) / ux
    const on = stop
      ? []
      : wide < RUN_ON
        ? [
            { x: edge, d: last.d + ud * wide },
            { x: edge, d: last.d + ud * wide + (RUN_ON - wide) },
          ]
        : [{ x: last.x + ux * RUN_ON, d: last.d + ud * RUN_ON }]
    // Until he gets to the end line he runs the route exactly as he would on an open field.
    const capFrom = yardsTo(runner, cap)
    if (capFrom == null) return runner
    const path = capRoute(start, [...points, ...on], cap, outside)
    return {
      ...runner,
      points: capRoute(start, points, cap, outside),
      path,
      capFrom,
      pathFrom: pathTo(start, path, cap),
    }
  })
}

/** Where a receiver is t seconds after the snap. */
export function runnerAt(runner: Runner, t: number): Pt {
  const left = Math.max(0, t - 0.12) * runner.speed
  if (runner.path == null || runner.capFrom == null || left < runner.capFrom) {
    return alongRoute(runner, left)
  }
  let rest = left - runner.capFrom + (runner.pathFrom ?? 0)
  let from = runner.start
  for (const to of runner.path) {
    const leg = Math.hypot(to.x - from.x, to.d - from.d)
    if (rest <= leg) {
      const u = leg === 0 ? 0 : rest / leg
      return { x: from.x + (to.x - from.x) * u, d: from.d + (to.d - from.d) * u }
    }
    rest -= leg
    from = to
  }
  return from
}

/** Where a receiver is after running this many yards of his route as drawn. */
function alongRoute(runner: Runner, run: number): Pt {
  let left = run
  let from = runner.start
  for (const to of runner.points) {
    const leg = Math.hypot(to.x - from.x, to.d - from.d)
    if (left <= leg) {
      const u = leg === 0 ? 0 : left / leg
      return { x: from.x + (to.x - from.x) * u, d: from.d + (to.d - from.d) * u }
    }
    left -= leg
    from = to
  }
  if (runner.stop) return from
  // Past the drawn route: keep going the same way, stopping at the sideline.
  const n = runner.points.length
  const prev = n > 1 ? (runner.points[n - 2] as Pt) : runner.start
  const leg = Math.hypot(from.x - prev.x, from.d - prev.d) || 1
  return {
    x: clampX(from.x + ((from.x - prev.x) / leg) * left),
    d: from.d + ((from.d - prev.d) / leg) * left,
  }
}

/** How many yards of the drawn route he runs before he reaches this depth, if he ever does. */
function yardsTo(runner: Runner, depth: number): number | null {
  let run = 0
  let from = runner.start
  for (const to of runner.points) {
    const leg = Math.hypot(to.x - from.x, to.d - from.d)
    if (to.d >= depth && to.d > from.d) {
      return run + (leg * Math.max(0, depth - from.d)) / (to.d - from.d)
    }
    run += leg
    from = to
  }
  if (runner.stop) return null
  // Past the drawn route he keeps going the same way, and gains depth at the same rate
  // even once the sideline stops him going wider.
  const n = runner.points.length
  const prev = n > 1 ? (runner.points[n - 2] as Pt) : runner.start
  const leg = Math.hypot(from.x - prev.x, from.d - prev.d) || 1
  const rate = (from.d - prev.d) / leg
  return rate > 0 ? run + (depth - from.d) / rate : null
}

/** How far along a path it first gets to this depth. */
function pathTo(start: Pt, path: readonly Pt[], depth: number): number {
  let run = 0
  let from = start
  for (const to of path) {
    const leg = Math.hypot(to.x - from.x, to.d - from.d)
    if (to.d >= depth - 1e-9 && to.d > from.d) {
      return run + (leg * Math.max(0, depth - from.d)) / (to.d - from.d)
    }
    run += leg
    from = to
  }
  return run
}
