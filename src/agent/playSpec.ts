import { z } from 'zod'
import { slotJersey, slotPosition } from '../diagram/draftPreview'
import { PRESETS } from '../diagram/presets'
import { templatePreset, type FormationTemplate } from '../diagram/templates'
import { compileChart } from '../editor/compileAdapter'
import { FORMATION_LIBRARY } from '../formations/library'
import { COVER_2_LOOK, COVER_3_LOOK } from '../play/cover2Look'
import { validatePlay } from '../play/load'
import type {
  Leg,
  LookPlayer,
  LookSource,
  PlaySide,
  PlaySource,
  SourcePlayer,
} from '../play/sourceTypes'
import type { BallSegment } from '../play/types'
import { legsSeconds, ROUTE_IDS } from '../playbook/routeTree'
import { JobError, jobLegs, stepsOf, stepsText, type Job, type Step } from './jobs'

/**
 * A play as an agent describes it: a formation by name, then what each player does. The
 * connector turns it into the app's own PlaySource and look, and the app's own compiler
 * decides whether it is a play.
 */
const yard = z.number().min(-60).max(60)

const StepSchema = z
  .object({
    up: yard.describe('Yards downfield. Negative moves back toward the offense’s own end zone.'),
    out: yard
      .optional()
      .describe('Yards toward the player’s own sideline. Negative moves toward the middle.'),
    left: yard
      .optional()
      .describe('Yards to the offense’s left, instead of out. Negative moves right.'),
  })
  .strict()

export const JobSchema = z
  .object({
    slot: z
      .string()
      .min(1)
      .max(32)
      .describe('The player’s slot in the formation, such as x, z, rb, mike. See list_formations.'),
    align: z
      .object({
        up: yard.describe(
          'Yards past the line of scrimmage. The offense lines up at -0.5 or less.',
        ),
        left: yard.describe('Yards to the offense’s left of the ball. Negative is right.'),
      })
      .strict()
      .optional()
      .describe('Only to move a player off the formation’s spot.'),
    route: z.enum(ROUTE_IDS).optional().describe('A route from the app’s route tree.'),
    depth: z
      .number()
      .min(1)
      .max(40)
      .optional()
      .describe('Yards before the break, for routes with a stem (post, corner, dig, out, curl).'),
    steps: z
      .array(StepSchema)
      .max(10)
      .optional()
      .describe(
        'The path step by step, when no named route fits. Each step starts where the last ended.',
      ),
  })
  .strict()
export type JobInput = z.infer<typeof JobSchema>

const BallSchema = z
  .object({
    throw_to: z.string().max(32).optional().describe('Slot the quarterback throws to.'),
    hand_to: z.string().max(32).optional().describe('Slot the quarterback hands off to.'),
    at: z
      .number()
      .min(0.5)
      .max(8)
      .optional()
      .describe('Seconds after the snap when the ball leaves the quarterback.'),
  })
  .strict()

export const PlaySpecSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    side: z.enum(['offense', 'defense']).default('offense').describe('Whose play this is.'),
    description: z.string().max(500).optional().describe('One or two sentences for the coaches.'),
    formation: z
      .string()
      .max(80)
      .describe('Our formation, by name, from list_formations. For a defense play, our front.'),
    against: z
      .string()
      .max(80)
      .optional()
      .describe(
        'The other side’s look, by name. Defaults to Cover 2, or Gun Spread for a defense.',
      ),
    yard_line: z
      .number()
      .int()
      .min(1)
      .max(99)
      .default(25)
      .describe('Ball spot, counted from our own goal line.'),
    hash: z.enum(['L', 'M', 'R']).default('M'),
    players: z
      .array(JobSchema)
      .max(11)
      .describe(
        'What our players do. Anyone left out holds their spot; the line and QB pass protect.',
      ),
    against_players: z
      .array(JobSchema)
      .max(11)
      .optional()
      .describe('What the other side does. Left out, they hold their spots.'),
    ball: BallSchema.optional().describe('Left out, the quarterback keeps it.'),
  })
  .strict()
export type PlaySpec = z.infer<typeof PlaySpecSchema>

/** A change to a saved draft. Players not listed keep exactly what they had. */
export const PlayChangeSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().max(500).optional(),
    players: z.array(JobSchema).max(11).optional(),
    against: z.string().max(80).optional().describe('Swap the other side’s look, by name.'),
    against_players: z.array(JobSchema).max(11).optional(),
    ball: BallSchema.optional(),
  })
  .strict()
export type PlayChange = z.infer<typeof PlayChangeSchema>

export interface BuiltPlay {
  source: PlaySource
  look: LookSource
}

export type BuildResult =
  { ok: true; play: BuiltPlay; notes: string[] } | { ok: false; errors: string[] }

/** A formation an agent can name: our side of a play, or the look it faces. */
export interface NamedFormation {
  name: string
  side: PlaySide
  origin: 'built-in' | 'team'
  players: LookPlayer[]
  /** Set for the stock looks, which carry a front and coverage. */
  look?: LookSource
}

/** Every formation this team can use. A team's own name wins over a built-in's. */
export function namedFormations(templates: readonly FormationTemplate[]): NamedFormation[] {
  const fromSpots = (
    preset: ReturnType<typeof templatePreset>,
    origin: NamedFormation['origin'],
  ): NamedFormation => ({
    name: preset.name,
    side: preset.side,
    origin,
    players: preset.spots.map((spot) => ({
      slot: spot.slot,
      position: slotPosition(spot.slot, preset.side),
      jersey: slotJersey(spot.slot, preset.side),
      ...(spot.color != null ? { color: spot.color } : {}),
      face: preset.side === 'offense' ? 0 : 180,
      align: { dx: spot.dx, dy: spot.dy },
      legs: [],
    })),
  })
  const fromLook = (look: LookSource): NamedFormation => ({
    name: look.name,
    side: look.side,
    origin: 'built-in',
    players: look.players,
    look,
  })
  const all = [
    ...templates
      .filter((t) => t.archivedAt == null)
      .map((t) => fromSpots(templatePreset(t), 'team')),
    ...PRESETS.map((preset) => fromSpots(preset, 'built-in')),
    ...[COVER_2_LOOK, COVER_3_LOOK, ...FORMATION_LIBRARY].map(fromLook),
  ]
  const seen = new Set<string>()
  return all.filter((item) => {
    const id = `${item.side}:${plain(item.name)}`
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

const plain = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

function findFormation(
  name: string,
  side: PlaySide,
  formations: readonly NamedFormation[],
): NamedFormation | string {
  const wanted = plain(name)
  const own = formations.filter((item) => item.side === side)
  const exact = own.find((item) => plain(item.name) === wanted)
  if (exact != null) return exact
  // "Cover 2" for "Cover 2 (4-3 Over)", but never a guess between two.
  const near = own.filter((item) => item.look != null && plain(item.name).startsWith(`${wanted} `))
  if (near.length === 1) return near[0]!
  return `There is no ${side} formation named “${name}”. Use one of: ${own.map((f) => f.name).join(', ')}.`
}

/**
 * A look's defender set on a receiver ("strong#1"): which side he's on is only known once the
 * offense lines up, and his steps are never mirrored, so "out" has no fixed direction.
 */
const onReceiver = (player: SourcePlayer | LookPlayer): boolean =>
  'anchor' in player.align && player.align.anchor !== 'ball'

const LINE = new Set(['LT', 'LG', 'C', 'RG', 'RT'])
const SNAP_SECONDS = 0.35
const FLIGHT_SECONDS = 0.7
const HANDOFF_SECONDS = 0.9
const AFTER_CATCH = 0.6
const MAX_SECONDS = 15

const halfUp = (v: number) => Math.ceil(v * 2 - 1e-9) / 2

/** Put jobs on a side's players. Collects every problem instead of stopping at the first. */
function applyJobs<P extends SourcePlayer | LookPlayer>(
  players: readonly P[],
  jobs: readonly JobInput[],
  errors: string[],
): P[] {
  const known = new Map(players.map((player) => [player.slot, player]))
  const seen = new Set<string>()
  const out = new Map<string, P>()
  for (const job of jobs) {
    const slot = job.slot.trim().toLowerCase()
    const player = known.get(slot)
    if (player == null) {
      errors.push(`${job.slot}: no such slot here. Slots: ${[...known.keys()].join(', ')}.`)
      continue
    }
    if (seen.has(slot)) {
      errors.push(`${slot}: listed twice.`)
      continue
    }
    seen.add(slot)
    let next: P = player
    if (job.align != null) {
      // A spot in yards replaces lining up on a receiver.
      next = { ...player, align: { dx: job.align.up, dy: job.align.left } }
      delete (next as SourcePlayer).anchor
    }
    if (job.route != null || job.steps != null) {
      try {
        if (onReceiver(next) && (job.route != null || job.steps?.some((step) => step.out))) {
          throw new JobError('This defender lines up on a receiver, so write steps with “left”.')
        }
        next = { ...next, legs: jobLegs(job as Job, next as SourcePlayer) }
      } catch (error) {
        if (!(error instanceof JobError)) throw error
        errors.push(`${slot}: ${error.message}`)
      }
    } else if (job.depth != null) {
      errors.push(`${slot}: a depth needs a route.`)
    }
    out.set(slot, next)
  }
  return players.map((player) => out.get(player.slot) ?? player)
}

interface BallInput {
  throw_to?: string | undefined
  hand_to?: string | undefined
  at?: number | undefined
}

/** The ball's path and how long the play runs. */
function ballPath(
  offense: readonly { slot: string; legs: readonly Leg[]; align: { dx: number } }[],
  everyone: readonly { legs: readonly Leg[] }[],
  ball: BallInput | undefined,
  errors: string[],
): { segments: BallSegment[]; duration: number; snap: PlaySource['ball']['snap'] } {
  const qb = offense.find((player) => player.slot === 'qb')
  const snap = qb != null && qb.align.dx < -3 ? 'shotgun' : 'under-center'
  const routeEnd = Math.max(0, ...everyone.map((player) => legsSeconds(player.legs)))
  const slots = new Set(offense.map((player) => player.slot))
  const target = (ball?.throw_to ?? ball?.hand_to)?.trim().toLowerCase()
  if (ball?.throw_to != null && ball.hand_to != null) {
    errors.push('ball: use throw_to or hand_to, not both.')
  }
  if (target != null && (!slots.has(target) || target === 'qb')) {
    errors.push(`ball: “${target}” can’t take it. Slots: ${[...slots].join(', ')}.`)
  }
  if (qb == null || !slots.has('c')) {
    // A play with no quarterback slot: the first player just holds the ball.
    const duration = Math.min(MAX_SECONDS, halfUp(Math.max(routeEnd, 3)))
    return {
      segments: [{ kind: 'carried', t0: 0, t1: duration, carrier: offense[0]?.slot ?? 'qb' }],
      duration,
      snap,
    }
  }
  const start: BallSegment = {
    kind: 'flight',
    t0: 0,
    t1: SNAP_SECONDS,
    from: 'c',
    to: 'qb',
    apex: snap === 'shotgun' ? 0.3 : 0,
  }
  if (target == null || !slots.has(target)) {
    const duration = Math.min(MAX_SECONDS, halfUp(Math.max(routeEnd, 3)))
    return {
      segments: [start, { kind: 'carried', t0: SNAP_SECONDS, t1: duration, carrier: 'qb' }],
      duration,
      snap,
    }
  }
  const handoff = ball?.hand_to != null
  const flight = handoff ? 0.2 : FLIGHT_SECONDS
  const runner = offense.find((player) => player.slot === target)
  // Left to us, a throw arrives as the route ends.
  const arrives = Math.round((legsSeconds(runner?.legs ?? []) - FLIGHT_SECONDS) * 10) / 10
  const leaves = ball?.at ?? (handoff ? HANDOFF_SECONDS : Math.min(3.5, Math.max(0.8, arrives)))
  const caught = Math.round((leaves + flight) * 100) / 100
  const duration = Math.min(MAX_SECONDS, halfUp(Math.max(routeEnd, caught + AFTER_CATCH, 3)))
  return {
    segments: [
      start,
      { kind: 'carried', t0: SNAP_SECONDS, t1: leaves, carrier: 'qb' },
      { kind: 'flight', t0: leaves, t1: caught, from: 'qb', to: target, apex: handoff ? 0 : 2 },
      { kind: 'carried', t0: caught, t1: duration, carrier: target },
    ],
    duration,
    snap,
  }
}

/** The app's own checks, in words: what stops the play, or what is worth a second look. */
export function checkBuilt(play: BuiltPlay): { errors: string[]; notes: string[] } {
  const chart = compileChart(play.source, play.look)
  if (chart.play == null) {
    return { errors: chart.issues.map((issue) => `${where(issue.ref)}${issue.message}`), notes: [] }
  }
  const checked = validatePlay(chart.play)
  return { errors: [], notes: checked.ok ? checked.warnings.map((w) => w.message) : [] }
}

function where(ref: { side: string; slot: string } | null): string {
  return ref == null ? '' : `${ref.slot}: `
}

function finish(play: BuiltPlay, errors: string[], notes: string[]): BuildResult {
  if (errors.length > 0) return { ok: false, errors }
  const checked = checkBuilt(play)
  if (checked.errors.length > 0) return { ok: false, errors: checked.errors }
  return { ok: true, play, notes: [...notes, ...checked.notes] }
}

const stock = (side: PlaySide) => (side === 'defense' ? 'Cover 2 (4-3 Over)' : 'Gun Spread')
const other = (side: PlaySide): PlaySide => (side === 'offense' ? 'defense' : 'offense')

function lookFrom(formation: NamedFormation): LookSource {
  return (
    formation.look ?? {
      id: plain(formation.name).replace(/ /g, '-'),
      name: formation.name,
      side: formation.side,
      ...(formation.side === 'defense' ? { front: formation.name } : {}),
      players: formation.players,
    }
  )
}

/** A play that lines up nobody holding still by accident: say who has no job. */
function idleNote(source: PlaySource): string[] {
  const idle = source.players
    .filter((player) => player.legs.length === 0)
    .map((player) => player.slot.toUpperCase())
  return idle.length === 0 ? [] : [`${idle.join(', ')} hold their spots.`]
}

/** Build a new play from an agent's description. */
export function buildPlay(spec: PlaySpec, formations: readonly NamedFormation[]): BuildResult {
  const errors: string[] = []
  const ours = findFormation(spec.formation, spec.side, formations)
  const theirs = findFormation(
    spec.against ?? stock(other(spec.side)),
    other(spec.side),
    formations,
  )
  if (typeof ours === 'string') errors.push(ours)
  if (typeof theirs === 'string') errors.push(theirs)
  if (typeof ours === 'string' || typeof theirs === 'string') return { ok: false, errors }

  const base: SourcePlayer[] = ours.players.map((player) => {
    const { align, ...rest } = player
    return 'anchor' in align
      ? { ...rest, anchor: align.anchor, align: { dx: align.dx, dy: align.dy } }
      : { ...rest, align }
  })
  const underCenter = base.some((player) => player.slot === 'qb' && player.align.dx > -3)
  const dressed = base.map((player) => {
    if (spec.side === 'defense') return player
    if (LINE.has(player.position))
      return { ...player, legs: jobLegs({ route: 'pass-pro' }, player) }
    if (player.slot !== 'qb') return player
    return { ...player, legs: jobLegs({ route: underCenter ? 'qb-drop-3' : 'qb-drop' }, player) }
  })
  const players = applyJobs(dressed, spec.players, errors)
  const look = lookFrom(theirs)
  const lookPlayers = applyJobs(look.players, spec.against_players ?? [], errors)
  const offense = spec.side === 'offense' ? players : lookPlayers
  const path = ballPath(offense, [...players, ...lookPlayers], spec.ball, errors)
  const source: PlaySource = {
    sourceVersion: 1,
    name: spec.name,
    side: spec.side,
    formation: ours.name,
    ...(spec.description != null && spec.description !== ''
      ? { description: spec.description }
      : {}),
    ballSpot: { yardLine: spec.yard_line, hash: spec.hash },
    duration: path.duration,
    players,
    defaultLookId: look.id,
    ball: { snap: path.snap, segments: path.segments },
    adjustments: [],
  }
  return finish({ source, look: { ...look, players: lookPlayers } }, errors, idleNote(source))
}

/** Which slot has the ball at the end, and how it got there, from a saved play. */
export function ballOf(source: PlaySource): BallInput {
  const last = source.ball.segments.filter((segment) => segment.kind === 'flight').at(-1)
  if (last == null || last.kind !== 'flight' || last.to === 'qb') return {}
  const handoff = last.t1 - last.t0 < 0.4 && (last.apex ?? 2) < 1
  return { [handoff ? 'hand_to' : 'throw_to']: last.to, at: last.t0 }
}

/** Change a saved draft. Everyone not named keeps their spot, path, timing and colour. */
export function revisePlay(
  current: BuiltPlay,
  change: PlayChange,
  formations: readonly NamedFormation[],
): BuildResult {
  const errors: string[] = []
  const side = current.source.side
  let look = current.look
  if (change.against != null) {
    const found = findFormation(change.against, other(side), formations)
    if (typeof found === 'string') return { ok: false, errors: [found] }
    look = lookFrom(found)
  }
  const players = applyJobs(current.source.players, change.players ?? [], errors)
  look = { ...look, players: applyJobs(look.players, change.against_players ?? [], errors) }
  const moved = change.players != null || change.against != null || change.against_players != null
  const source: PlaySource = {
    ...current.source,
    ...(change.name != null ? { name: change.name } : {}),
    ...(change.description != null ? { description: change.description } : {}),
    ...(change.against != null ? { defaultLookId: look.id } : {}),
    players,
  }
  const everyone = [...players, ...look.players]
  if (change.ball != null) {
    const offense = side === 'offense' ? players : look.players
    const path = ballPath(offense, everyone, change.ball, errors)
    source.duration = path.duration
    source.ball = { snap: path.snap, segments: path.segments }
  } else if (moved) {
    // Same ball path, run long enough for the longest route.
    const longest = halfUp(Math.max(0, ...everyone.map((player) => legsSeconds(player.legs))))
    source.duration = Math.min(MAX_SECONDS, Math.max(source.duration, longest))
    source.ball = {
      ...source.ball,
      segments: source.ball.segments.map((segment, i, all) =>
        i === all.length - 1 ? { ...segment, t1: source.duration } : segment,
      ),
    }
  }
  return finish({ source, look }, errors, idleNote(source))
}

export interface PlayerSummary {
  slot: string
  position: string
  align: { up: number; left: number } | { on: string; up: number; out: number }
  steps: Step[]
  path: string
}

/** A player as an agent reads one, in the same words it writes. */
function summarize(player: SourcePlayer | LookPlayer): PlayerSummary {
  const anchor = 'anchor' in player.align ? player.align.anchor : (player as SourcePlayer).anchor
  const { dx, dy } = player.align
  const steps: Step[] = onReceiver(player)
    ? player.legs.map((leg) => ({ up: leg.to.dx, left: leg.to.dy }))
    : stepsOf(player.legs, player as SourcePlayer)
  return {
    slot: player.slot,
    position: player.position,
    align:
      anchor != null && anchor !== 'ball' ? { on: anchor, up: dx, out: dy } : { up: dx, left: dy },
    steps: steps.map(({ up, out, left }) => ({
      up,
      ...(out ? { out } : {}),
      ...(left ? { left } : {}),
    })),
    path: stepsText(steps) || 'holds',
  }
}

export function describePlay(play: BuiltPlay) {
  const ball = ballOf(play.source)
  return {
    name: play.source.name,
    side: play.source.side,
    ...(play.source.formation != null ? { formation: play.source.formation } : {}),
    ...(play.source.description != null ? { description: play.source.description } : {}),
    yard_line: play.source.ballSpot.yardLine,
    hash: play.source.ballSpot.hash,
    seconds: play.source.duration,
    ball,
    players: play.source.players.map(summarize),
    against: { name: play.look.name, players: play.look.players.map(summarize) },
  }
}
