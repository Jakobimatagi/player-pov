import type { Position } from '../play/types'
import { pathAt, runPath, type Keyframe, type OffenseInput, type Point } from './offense'

/**
 * The built-in offense for the daily game: two formations and a handful of pass
 * concepts every QB room teaches. Routes are written per receiver as (depth, outside)
 * steps from his alignment, where outside points to his own sideline.
 */

export type RouteName =
  | 'go'
  | 'seam'
  | 'hitch'
  | 'slant'
  | 'quickOut'
  | 'deepOut'
  | 'dig'
  | 'post'
  | 'corner'
  | 'curl'
  | 'flat'
  | 'drag'
  | 'shallow'
  | 'check'
  | 'swing'
  | 'cross'

/** [depth, outside] steps. Depth is yards past the line, outside is yards toward his sideline. */
const ROUTES: Record<RouteName, readonly [number, number][]> = {
  go: [[28, 1]],
  seam: [[28, -1]],
  hitch: [
    [6, 0],
    [5, 0.3],
  ],
  slant: [
    [2, 0],
    [7, -6],
    [12, -11],
  ],
  quickOut: [
    [5, 0],
    [5, 7],
  ],
  deepOut: [
    [12, 0],
    [11.5, 9],
  ],
  dig: [
    [12, 0],
    [12, -16],
  ],
  post: [
    [11, 0],
    [26, -9],
  ],
  corner: [
    [10, 0],
    [16, 11],
  ],
  curl: [
    [12, 0],
    [10, -1.5],
  ],
  flat: [
    [1.5, 2],
    [3, 9],
    [3, 13],
  ],
  drag: [
    [2, -1],
    [4, -10],
    [4.5, -24],
  ],
  shallow: [
    [3, -1],
    [6, -10],
    [6.5, -24],
  ],
  check: [
    [2, 3],
    [4, 4.5],
  ],
  swing: [
    [-1, 4],
    [1, 9],
    [2, 13],
  ],
  cross: [
    [10, 0],
    [17, -24],
  ],
}

/** Routes that settle in a window. The rest keep running after their last break. */
const SETTLE: ReadonlySet<RouteName> = new Set(['hitch', 'curl', 'check'])

export type FormationName = 'doubles' | 'trips'

interface Spot {
  id: string
  label: string
  position: Position
  jersey: number
  /** Yards from the ball toward the offense's right sideline is negative. */
  dy: number
  /** Off the ball (slot) or on it. */
  off: boolean
}

const FORMATION_SPOTS: Record<FormationName, Spot[]> = {
  doubles: [
    { id: 'x', label: 'X', position: 'WR', jersey: 1, dy: 19, off: false },
    { id: 'h', label: 'H', position: 'WR', jersey: 84, dy: 10, off: true },
    { id: 'y', label: 'Y', position: 'WR', jersey: 88, dy: -10, off: true },
    { id: 'z', label: 'Z', position: 'WR', jersey: 11, dy: -19, off: false },
  ],
  trips: [
    { id: 'x', label: 'X', position: 'WR', jersey: 1, dy: 19, off: false },
    { id: 'y', label: 'Y', position: 'TE', jersey: 88, dy: -5.5, off: true },
    { id: 'h', label: 'H', position: 'WR', jersey: 84, dy: -12, off: true },
    { id: 'z', label: 'Z', position: 'WR', jersey: 11, dy: -19, off: false },
  ],
}

export const FORMATION_LABEL: Record<FormationName, string> = {
  doubles: 'Gun Doubles',
  trips: 'Gun Trips',
}

export interface Concept {
  id: string
  name: string
  formation: FormationName
  /** Route per receiver id, plus the back. */
  routes: Record<'x' | 'h' | 'y' | 'z' | 'rb', RouteName>
}

export const CONCEPTS: readonly Concept[] = [
  {
    id: 'smash',
    name: 'Smash',
    formation: 'doubles',
    routes: { x: 'hitch', h: 'corner', y: 'corner', z: 'hitch', rb: 'check' },
  },
  {
    id: 'verts',
    name: 'Four Verticals',
    formation: 'doubles',
    routes: { x: 'go', h: 'seam', y: 'seam', z: 'go', rb: 'check' },
  },
  {
    id: 'slant-flat',
    name: 'Slant Flat',
    formation: 'doubles',
    routes: { x: 'slant', h: 'flat', y: 'flat', z: 'slant', rb: 'check' },
  },
  {
    id: 'mesh',
    name: 'Mesh',
    formation: 'doubles',
    routes: { x: 'go', h: 'drag', y: 'shallow', z: 'curl', rb: 'swing' },
  },
  {
    id: 'dagger',
    name: 'Dagger',
    formation: 'doubles',
    routes: { x: 'dig', h: 'seam', y: 'quickOut', z: 'curl', rb: 'check' },
  },
  {
    id: 'flood',
    name: 'Flood',
    formation: 'trips',
    routes: { x: 'dig', h: 'deepOut', y: 'flat', z: 'go', rb: 'check' },
  },
  {
    id: 'y-cross',
    name: 'Y Cross',
    formation: 'trips',
    routes: { x: 'post', h: 'curl', y: 'cross', z: 'go', rb: 'swing' },
  },
]

export const RECEIVER_SPEED: Partial<Record<Position, number>> = {
  WR: 7.2,
  TE: 6.4,
  RB: 6.6,
  FB: 6.2,
}

const LINE: { id: string; position: Position; jersey: number; dy: number }[] = [
  { id: 'lt', position: 'LT', jersey: 76, dy: 3.6 },
  { id: 'lg', position: 'LG', jersey: 66, dy: 1.8 },
  { id: 'c', position: 'C', jersey: 55, dy: 0 },
  { id: 'rg', position: 'RG', jersey: 64, dy: -1.8 },
  { id: 'rt', position: 'RT', jersey: 72, dy: -3.6 },
]

/** Where the QB settles after his drop, in yards behind the line. */
export const QB_SET_DEPTH = 6.5

export interface BuildOptions {
  losX?: number
  ballY?: number
  /** Flip the formation to the other side. */
  mirror?: boolean
}

function linear(frames: Keyframe[]) {
  return (t: number, out: Point) => pathAt(frames, t, out)
}

/** The concept as eleven offensive players with timed paths. */
export function buildConcept(concept: Concept, options: BuildOptions = {}): OffenseInput {
  const L = options.losX ?? 35
  const B = options.ballY ?? 26.67
  const flip = options.mirror === true ? -1 : 1
  const players: OffenseInput['players'] = []
  for (const line of LINE) {
    const y = B + line.dy
    players.push({
      id: line.id,
      position: line.position,
      jersey: line.jersey,
      label: line.position,
      eligible: false,
      at: linear([
        { t: 0, x: L - 0.6, y },
        { t: 0.6, x: L - 1.9, y },
        { t: 3.2, x: L - 2.8, y },
      ]),
    })
  }
  players.push({
    id: 'qb',
    position: 'QB',
    jersey: 7,
    label: 'QB',
    eligible: false,
    at: linear([
      { t: 0, x: L - 5, y: B },
      { t: 0.6, x: L - QB_SET_DEPTH, y: B },
    ]),
  })
  // The back sets up on the weak side of trips, and on the left of the QB otherwise.
  const backSide = flip
  const backStart = { x: L - 5, y: B + 1.6 * backSide }
  players.push({
    id: 'rb',
    position: 'RB',
    jersey: 22,
    label: 'RB',
    eligible: true,
    at: linear(route(backStart, backSide, concept.routes.rb, RECEIVER_SPEED.RB ?? 6.6, L, 0.15)),
  })
  for (const spot of FORMATION_SPOTS[concept.formation]) {
    const dy = spot.dy * flip
    const side = dy >= 0 ? 1 : -1
    const start = { x: spot.off ? L - 1.2 : L - 0.5, y: B + dy }
    const name = concept.routes[spot.id as 'x' | 'h' | 'y' | 'z']
    players.push({
      id: spot.id,
      position: spot.position,
      jersey: spot.jersey,
      label: spot.label,
      eligible: true,
      at: linear(route(start, side, name, RECEIVER_SPEED[spot.position] ?? 7, L, 0)),
    })
  }
  return {
    name: concept.name,
    formation: FORMATION_LABEL[concept.formation],
    losX: L,
    ballY: B,
    players,
  }
}

/** Absolute keyframes for one route from a start spot. side is +1 for the left, -1 right. */
export function route(
  start: Point,
  side: number,
  name: RouteName,
  speed: number,
  losX: number,
  delay: number,
): Keyframe[] {
  const points = ROUTES[name].map(([depth, outside]) => ({
    x: losX + depth,
    y: clampY(start.y + outside * side),
  }))
  if (!SETTLE.has(name)) {
    const last = points[points.length - 1] as Point
    const prev = points[points.length - 2] ?? start
    const dx = last.x - prev.x
    const dy = last.y - prev.y
    const len = Math.hypot(dx, dy)
    if (len > 0) {
      // Keep running the same way, and turn upfield at the sideline.
      const on = { x: last.x + (dx / len) * 15, y: last.y + (dy / len) * 15 }
      if (on.y < 1.3 || on.y > 52) {
        const edge = on.y < 1.3 ? 1.3 : 52
        const u = Math.abs((edge - last.y) / ((dy / len) * 15 || 1))
        const turn = { x: last.x + (dx / len) * 15 * u, y: edge }
        points.push(turn, { x: turn.x + 15 * (1 - u) + 4, y: edge })
      } else points.push(on)
    }
  }
  return runPath(start, points, speed, delay)
}

function clampY(y: number): number {
  return Math.min(52, Math.max(1.3, y))
}
