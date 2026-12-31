import type { LineType } from '../diagram/types'
import { buildRoute, outsideSign, ROUTE_IDS, routeName, type RouteId } from '../playbook/routeTree'
import type { Leg, SourcePlayer } from '../play/sourceTypes'

/**
 * What one player does, in the words a coach (or a coach's agent) uses: a named route, or
 * steps in yards. Shared by the connector's tools and the editor's "Play as text" box, so
 * both write the same plays.
 */
export interface Step {
  /** Yards downfield. Negative is back toward the offense's own end zone. */
  up: number
  /** Yards toward the player's own sideline. Negative is toward the middle. */
  out?: number
  /** Yards to the offense's left instead of `out`. Negative is right. */
  left?: number
}

export interface Job {
  route?: RouteId
  /** Yards before the break, for a route with a stem (post, dig, out). */
  depth?: number
  steps?: Step[]
}

type Runner = Pick<SourcePlayer, 'position' | 'align' | 'anchor'>

const round1 = (v: number) => Math.round(v * 10) / 10 + 0

/** Names coaches use for routes the tree calls something else. */
const ALIASES: Record<string, RouteId> = {
  fly: 'go',
  streak: 'go',
  vertical: 'go',
  nine: 'go',
  square: 'dig',
  'deep in': 'dig',
  'deep out': 'out',
  'speed out': 'quick-out',
  flag: 'corner',
  hook: 'curl',
  comebacker: 'comeback',
  shallow: 'drag',
  cross: 'drag',
  sit: 'stick',
  arrow: 'flat',
  'pass block': 'pass-pro',
  'pass protect': 'pass-pro',
  protect: 'pass-pro',
  drop: 'qb-drop',
  'three step drop': 'qb-drop-3',
}

const key = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ')

const BY_NAME = new Map<string, RouteId>([
  ...ROUTE_IDS.map((id) => [key(id), id] as const),
  ...ROUTE_IDS.map((id) => [key(routeName(id)), id] as const),
  ...Object.entries(ALIASES),
])

/** The route a name means, or null. Case, spaces and dashes don't matter. */
export function findRoute(name: string): RouteId | null {
  return BY_NAME.get(key(name)) ?? null
}

/** Whether a route has a straight stem before its break, so `depth` means something. */
export function hasStem(route: RouteId): boolean {
  const first = buildRoute(route, { position: 'WR', align: { dx: 0, dy: 10 } })[0]
  return first?.label === 'stem'
}

const STEP_SPEED: Partial<Record<SourcePlayer['position'], number>> = {
  WR: 7,
  RB: 6.5,
  FB: 5.5,
  TE: 6,
  QB: 3,
  LB: 5.5,
  CB: 6,
  S: 6,
  DE: 4,
  DT: 3.5,
  NT: 3.5,
}

/** An anchored defender's sideways yards already mean "outside" (see SourcePlayer.anchor). */
const isAnchored = (player: Runner) => player.anchor != null && player.anchor !== 'ball'

/** A problem with one player's job, in words a coach can act on. */
export class JobError extends Error {}

/** The legs a job runs, from where the player lines up. */
export function jobLegs(job: Job, player: Runner): Leg[] {
  if (job.route != null && job.steps != null && job.steps.length > 0) {
    throw new JobError('Give a named route or steps, not both.')
  }
  const anchored = isAnchored(player)
  if (job.route != null) {
    const at = anchored ? { ...player, align: { dx: player.align.dx, dy: 1 } } : player
    const legs = buildRoute(job.route, at)
    if (job.depth == null) return legs
    if (!hasStem(job.route)) {
      throw new JobError(
        `${routeName(job.route)} has no stem, so it can’t take a depth. Use steps.`,
      )
    }
    return legs.map((leg, i) => (i === 0 ? { ...leg, to: { dx: job.depth!, dy: 0 } } : leg))
  }
  const sign = anchored ? 1 : outsideSign(player.align.dy)
  const speed = STEP_SPEED[player.position] ?? 2
  return (job.steps ?? []).map((step) => {
    if (step.out != null && step.left != null) {
      throw new JobError('A step takes “out” or “left”, not both.')
    }
    if (step.left != null && anchored) {
      throw new JobError('This defender lines up on a receiver, so use “out”, not “left”.')
    }
    const dy = step.left ?? (step.out ?? 0) * sign
    if (Math.hypot(step.up, dy) < 0.2) throw new JobError('A step has to cover some ground.')
    return { to: { dx: step.up, dy: dy + 0 }, speed, interp: 'linear' as const }
  })
}

/** The line ending a job is drawn with. */
export function jobLine(job: Job): LineType {
  if (job.route === 'pass-pro') return 'block'
  if (job.route === 'qb-drop' || job.route === 'qb-drop-3') return 'path'
  return 'route'
}

/** Legs back as steps, for showing a saved play. The inverse of `jobLegs` for `steps`. */
export function stepsOf(legs: readonly Leg[], player: Runner): Step[] {
  const sign = isAnchored(player) ? 1 : outsideSign(player.align.dy)
  return legs.map((leg) => ({ up: round1(leg.to.dx), out: round1(leg.to.dy * sign) }))
}

const yards = (v: number) => String(round1(Math.abs(v)))

/** One step as text: "up 10", "up 8 out 7", "back 2 in 1.5". */
export function stepText(step: Step): string {
  const parts: string[] = []
  if (round1(step.up) !== 0) parts.push(`${step.up > 0 ? 'up' : 'back'} ${yards(step.up)}`)
  if (step.left != null) {
    if (round1(step.left) !== 0) {
      parts.push(`${step.left > 0 ? 'left' : 'right'} ${yards(step.left)}`)
    }
  } else if (step.out != null && round1(step.out) !== 0) {
    parts.push(`${step.out > 0 ? 'out' : 'in'} ${yards(step.out)}`)
  }
  return parts.join(' ')
}

/** Steps as text: "up 10, up 10 in 7". Empty for a player who holds their spot. */
export function stepsText(steps: readonly Step[]): string {
  const text = steps
    .map(stepText)
    .filter((part) => part !== '')
    .join(', ')
  // "out 5" alone would read back as the out route broken at 5.
  return /^(in|out) [\d.]+$/.test(text) ? `up 0 ${text}` : text
}

const WORDS: Record<string, (n: number) => Partial<Record<'up' | 'out' | 'left', number>>> = {
  up: (n) => ({ up: n }),
  back: (n) => ({ up: -n }),
  down: (n) => ({ up: -n }),
  out: (n) => ({ out: n }),
  in: (n) => ({ out: -n }),
  left: (n) => ({ left: n }),
  right: (n) => ({ left: -n }),
}

/** Read `stepsText` back. Throws a JobError that names the words it couldn't read. */
export function parseSteps(text: string): Step[] {
  return text
    .split(/,|\bthen\b/i)
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => {
      const step: Step = { up: 0 }
      const rest = part.replace(
        /\b(up|back|down|out|in|left|right)\s+(\d+(?:\.\d+)?)(?:\s*(?:yards?|yds?))?\b/gi,
        (_, word: string, n: string) => {
          Object.assign(step, WORDS[word.toLowerCase()]!(Number(n)))
          return ''
        },
      )
      if (rest.replace(/\band\b/gi, '').trim() !== '') {
        throw new JobError(`I can’t read “${part}”. Write steps like “up 10, up 8 out 7”.`)
      }
      return step
    })
}

/** A job from text: a route name with an optional depth ("post 12"), or steps. */
export function parseJob(text: string): Job {
  const named = /^([a-z][a-z\s_-]*?)(?:\s+(\d+(?:\.\d+)?)(?:\s*(?:yards?|yds?))?)?$/i.exec(
    text.trim(),
  )
  const route = named == null ? null : findRoute(named[1]!)
  // "out 5" and "in 5" are routes with a depth, not one-word steps.
  if (route != null) return named![2] == null ? { route } : { route, depth: Number(named![2]) }
  if (named != null && !/^(up|back|down|left|right)\b/i.test(text.trim())) {
    throw new JobError(
      `I don’t know the route “${named[1]!.trim()}”. Use ${ROUTE_IDS.join(', ')}, or steps like “up 10, up 8 out 7”.`,
    )
  }
  return { steps: parseSteps(text) }
}
