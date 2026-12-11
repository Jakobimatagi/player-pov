import { toGoalOf } from './daily'
import {
  awayOutcome,
  buildSnap,
  defenderAt,
  offenseAt,
  type Outcome,
  planFlight,
  resolveThrow,
  sackOutcome,
  type Snap,
  type SnapSpec,
} from './engine'
import { COVERAGE_NAME, type Coverage, dist, type Protection, type ThrowType } from './field'
import { ROUTES, type Slot } from './plays'
import { playPoints, rightThrows } from './score'

/**
 * The 200-point grade for one snap, split into five buckets a player can learn from:
 *
 *   Read 80      the throw the read rules give for this play against this coverage
 *   Timing 40    letting it go as the receiver comes open, not before and not after
 *   Ball 20      bullet or touch, whichever the throw needed
 *   Eyes 20      calling the coverage before the snap
 *   1st down 40  moving the chains, or scoring
 *
 * A pick is -40 and nothing else counts. A checkdown to the back tops out at 65. The hint
 * costs 50. A sack keeps only the coverage call.
 *
 * Everything here comes from the engine and the read rules. Nothing is random, so the same
 * choices always grade the same, and a saved day can be graded again from its choices.
 */

export const BUCKETS = [
  { id: 'read', label: 'Read', max: 80, tone: 'bg-bucket-read', text: 'text-bucket-read' },
  { id: 'timing', label: 'Timing', max: 40, tone: 'bg-bucket-timing', text: 'text-bucket-timing' },
  { id: 'ball', label: 'Ball', max: 20, tone: 'bg-bucket-ball', text: 'text-bucket-ball' },
  { id: 'eyes', label: 'Eyes', max: 20, tone: 'bg-bucket-eyes', text: 'text-bucket-eyes' },
  { id: 'first', label: '1st down', max: 40, tone: 'bg-bucket-first', text: 'text-bucket-first' },
] as const

export type BucketId = (typeof BUCKETS)[number]['id']

export const PERFECT = 200
export const PICK_POINTS = -40
export const CHECKDOWN_CAP = 65
export const HINT_COST = 50
export const PERFECT_RATING = 158.3

/** What the quarterback did on a snap. Enough to play the snap again and grade it the same. */
export interface SnapChoice {
  protection: Protection
  call: Coverage | null
  hinted: boolean
  play:
    | { kind: 'throw'; target: number; type: ThrowType; at: number; checkdown: boolean }
    | { kind: 'away'; at: number }
    | { kind: 'sack' }
}

export interface BucketScore {
  points: number
  max: number
  why: string
}

export type Verdict =
  | 'perfect'
  | 'right-read'
  | 'gamble'
  | 'good-no-catch'
  | 'wrong-read'
  | 'checkdown'
  | 'pick'
  | 'sack'
  | 'smart-away'
  | 'away'

export const VERDICT_SAY: Record<Verdict, string> = {
  perfect: 'Perfect snap',
  'right-read': 'Right read',
  gamble: 'Gamble that worked',
  'good-no-catch': 'Good read, no catch',
  'wrong-read': 'Wrong read',
  checkdown: 'Checkdown',
  pick: 'Picked off',
  sack: 'Sacked',
  'smart-away': 'Smart throwaway',
  away: 'Thrown away',
}

/** When a receiver is open: the release times a throw to him would be caught. */
export interface Window {
  start: number
  end: number
}

export interface Grade {
  outcome: Outcome
  /** Yards gained, stopped at the goal line. */
  yards: number
  first: boolean
  td: boolean
  coverage: Coverage
  call: Coverage | null
  hinted: boolean
  /** The receiver thrown to, if the ball went to one. */
  slot: Slot | null
  type: ThrowType | null
  at: number | null
  checkdown: boolean
  read: boolean
  buckets: Record<BucketId, BucketScore>
  total: number
  verdict: Verdict
  /** One line from the coach. */
  coach: string
  /** Whom the quarterback reads, and why the throw is right, from the read rules. */
  key: string
  why: string
  /** The 200 throw: the right receiver, the ball he needed and when, or null to throw it away. */
  best: { target: number; slot: Slot; type: ThrowType; at: number } | null
  /** The perfect throw and what you did, in words. */
  bestSay: string
  youSay: string
}

const STEP = 0.05
const EARLIEST = 0.2

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

function seconds(n: number): string {
  return `${round1(n).toFixed(1)}s`
}

/** The release times to sample across the play, up to the rush getting home. */
export function sampleTimes(snap: Snap): number[] {
  const out: number[] = []
  for (let t = EARLIEST; t < snap.pressureT - 0.02; t += STEP) out.push(round1(t * 100) / 100)
  return out
}

/** How good a throw is for picking the better ball: a pick costs a lot. */
function worth(outcome: Outcome, distance: number): number {
  return outcome.result === 'pick' ? -40 : playPoints(outcome, distance)
}

/** The better of bullet and touch to this receiver at this moment. */
export function betterBall(
  snap: Snap,
  target: number,
  at: number,
): { type: ThrowType; outcome: Outcome; other: Outcome } {
  const bullet = resolveThrow(snap, target, 'bullet', at)
  const touch = resolveThrow(snap, target, 'touch', at)
  const d = snap.spec.distance
  return worth(touch, d) > worth(bullet, d)
    ? { type: 'touch', outcome: touch, other: bullet }
    : { type: 'bullet', outcome: bullet, other: touch }
}

/** The longest stretch of release times that a throw to this receiver is caught. */
export function openWindow(snap: Snap, target: number): Window | null {
  let best: Window | null = null
  let run: Window | null = null
  for (const t of sampleTimes(snap)) {
    if (betterBall(snap, target, t).outcome.result === 'complete') {
      run = run == null ? { start: t, end: t } : { start: run.start, end: t }
      if (best == null || run.end - run.start > best.end - best.start) best = { ...run }
    } else {
      run = null
    }
  }
  return best
}

/** Timing points: full marks for letting it go as he comes open, less for early or late. */
export function timingScore(window: Window | null, at: number): BucketScore {
  const max = 40
  if (window == null) return { points: 0, max, why: 'He was never open' }
  if (at < window.start) {
    const early = window.start - at
    return {
      points: Math.round(max * Math.max(0, 1 - early / 0.75)),
      max,
      why: `${seconds(early)} early, before he came open`,
    }
  }
  if (at <= window.start + 0.5) return { points: max, max, why: 'On time, as he came open' }
  if (at <= window.end) {
    const span = Math.max(0.05, window.end - window.start - 0.5)
    const late = at - window.start - 0.5
    return {
      points: Math.round(max - 20 * Math.min(1, late / span)),
      max,
      why: 'A beat late, still open',
    }
  }
  const late = at - window.end
  return {
    points: Math.round(20 * Math.max(0, 1 - late / 0.6)),
    max,
    why: `${seconds(late)} late, the window had closed`,
  }
}

function describeThrow(snap: Snap, target: number, type: ThrowType, at: number): string {
  const runner = snap.offense[target]
  if (runner == null) return ''
  return `${runner.slot} on the ${ROUTES[runner.route].say}, ${type === 'bullet' ? 'bullet' : 'touch'}, at ${seconds(at)}`
}

/** The throw worth 200: the first right receiver who comes open, with the ball he needs. */
export function perfectThrow(snap: Snap): Grade['best'] {
  const right = rightThrows(snap)
  for (const slot of right.slots) {
    const target = snap.offense.findIndex((runner) => runner.slot === slot)
    if (target < 0 || !snap.eligible.includes(target)) continue
    const window = openWindow(snap, target)
    if (window == null) continue
    return { target, slot, type: betterBall(snap, target, window.start).type, at: window.start }
  }
  return null
}

export function outcomeOf(snap: Snap, choice: SnapChoice): Outcome {
  const play = choice.play
  if (play.kind === 'sack') return sackOutcome()
  if (play.kind === 'away') return awayOutcome()
  return resolveThrow(snap, play.target, play.type, play.at)
}

export function snapFor(spec: SnapSpec, choice: Pick<SnapChoice, 'protection'>): Snap {
  return buildSnap(spec, choice.protection)
}

/** Grades one snap from what the quarterback chose. */
export function gradeSnap(snap: Snap, choice: SnapChoice): Grade {
  const outcome = outcomeOf(snap, choice)
  const spec = snap.spec
  const toGoal = toGoalOf(spec)
  const complete = outcome.result === 'complete'
  const yards = complete ? Math.min(outcome.yards, toGoal) : outcome.yards
  const td = complete && outcome.yards >= toGoal
  const first = complete && (td || yards >= spec.distance)
  const right = rightThrows(snap)
  const play = choice.play
  const thrown = play.kind === 'throw' ? play : null
  const slot = thrown == null ? null : (snap.offense[thrown.target]?.slot ?? null)
  const read =
    play.kind !== 'sack' &&
    (right.slots.length === 0 ? play.kind === 'away' : slot != null && right.slots.includes(slot))
  const best = perfectThrow(snap)
  const answer =
    right.slots.length === 0
      ? 'throw it away'
      : right.slots
          .map((s) => {
            const runner = snap.offense.find((r) => r.slot === s)
            return runner == null ? s : `${s} on the ${ROUTES[runner.route].say}`
          })
          .join(' or ')

  // Read
  const readScore: BucketScore = read
    ? { points: 80, max: 80, why: `Right read: ${answer}` }
    : {
        points: 0,
        max: 80,
        why: play.kind === 'sack' ? 'Held it too long' : `The read was ${answer}`,
      }

  // Timing and ball only count for a throw.
  let timing: BucketScore = { points: 0, max: 40, why: 'No throw' }
  let ball: BucketScore = { points: 0, max: 20, why: 'No throw' }
  if (thrown != null) {
    timing = timingScore(openWindow(snap, thrown.target), thrown.at)
    const other = resolveThrow(
      snap,
      thrown.target,
      thrown.type === 'bullet' ? 'touch' : 'bullet',
      thrown.at,
    )
    const mine = worth(outcome, spec.distance)
    const theirs = worth(other, spec.distance)
    const name = thrown.type === 'bullet' ? 'Bullet' : 'Touch'
    const otherName = thrown.type === 'bullet' ? 'touch' : 'bullet'
    ball =
      mine >= theirs
        ? {
            points: 20,
            max: 20,
            why: mine === theirs ? `${name}, either ball works` : `${name}, the right ball`,
          }
        : { points: 0, max: 20, why: `${name}, needed ${otherName}` }
  } else if (play.kind === 'away' && read) {
    timing = { points: 0, max: 40, why: 'Nothing to time: nobody was open' }
  }

  // Eyes: the pre-snap coverage call.
  const eyes: BucketScore = choice.hinted
    ? { points: 0, max: 20, why: 'Used the hint' }
    : choice.call == null
      ? { points: 0, max: 20, why: 'No coverage call' }
      : choice.call === spec.coverage
        ? { points: 20, max: 20, why: `Called it: ${COVERAGE_NAME[spec.coverage]}` }
        : {
            points: 0,
            max: 20,
            why: `Called ${COVERAGE_NAME[choice.call]}, it was ${COVERAGE_NAME[spec.coverage]}`,
          }

  const firstScore: BucketScore = first
    ? { points: 40, max: 40, why: td ? 'Touchdown' : `Moved the chains with ${yards}` }
    : {
        points: 0,
        max: 40,
        why: complete ? `${yards} yards, needed ${spec.distance}` : 'Short of the sticks',
      }

  const buckets = { read: readScore, timing, ball, eyes, first: firstScore }
  const checkdown = thrown?.checkdown === true
  let total = readScore.points + timing.points + ball.points + eyes.points + firstScore.points
  if (play.kind === 'sack') total = eyes.points
  if (checkdown) total = Math.min(total, CHECKDOWN_CAP)
  if (choice.hinted) total -= HINT_COST
  if (outcome.result === 'pick') total = PICK_POINTS
  total = Math.max(PICK_POINTS, total)

  const verdict: Verdict =
    outcome.result === 'pick'
      ? 'pick'
      : play.kind === 'sack'
        ? 'sack'
        : play.kind === 'away'
          ? read
            ? 'smart-away'
            : 'away'
          : total === PERFECT
            ? 'perfect'
            : checkdown
              ? 'checkdown'
              : complete
                ? read
                  ? 'right-read'
                  : 'gamble'
                : read
                  ? 'good-no-catch'
                  : 'wrong-read'

  const coach =
    verdict === 'perfect'
      ? `Textbook. ${right.why}`
      : verdict === 'pick'
        ? `That ball belonged to the defense. ${read ? 'Right man, wrong ball or wrong moment.' : `The read was ${answer}.`}`
        : verdict === 'sack'
          ? 'The rush got home. When a rusher comes free, the ball has to come out to the hot throw.'
          : read
            ? `Right idea. ${right.why}`
            : `Read ${right.key}. ${right.why}`

  return {
    outcome,
    yards,
    first,
    td,
    coverage: spec.coverage,
    call: choice.call,
    hinted: choice.hinted,
    slot,
    type: thrown?.type ?? null,
    at: thrown?.at ?? (play.kind === 'away' ? play.at : null),
    checkdown,
    read,
    buckets,
    total,
    verdict,
    coach,
    key: right.key,
    why: right.why,
    best,
    bestSay:
      best == null
        ? 'Throw it away: nobody the read gives you comes open.'
        : describeThrow(snap, best.target, best.type, best.at),
    youSay:
      thrown != null
        ? describeThrow(snap, thrown.target, thrown.type, thrown.at)
        : play.kind === 'away'
          ? `Threw it away at ${seconds(play.at)}`
          : 'Held it and took the sack',
  }
}

// ---------------------------------------------------------------- the throws you had

export interface ThrowRow {
  target: number
  slot: Slot
  route: string
  /** The better ball at the moment you let it go. */
  ball: ThrowType
  /** What that throw would have done. */
  ifThrown: Outcome
  /** Of every moment you could have thrown to him (with the better ball): how often it moved the chains, went 20 or more, or was picked. */
  firstPct: number
  bigPct: number
  pickPct: number
  isBest: boolean
  isYou: boolean
}

/** Every receiver you could have thrown to, from the engine. */
export function throwTable(snap: Snap, grade: Grade): ThrowRow[] {
  const at = grade.at ?? grade.best?.at ?? 1.5
  const times = sampleTimes(snap)
  const toGoal = toGoalOf(snap.spec)
  return snap.eligible.map((target) => {
    const runner = snap.offense[target] as Snap['offense'][number]
    const now = betterBall(snap, target, at)
    let firsts = 0
    let bigs = 0
    let picks = 0
    for (const t of times) {
      const out = betterBall(snap, target, t).outcome
      if (out.result === 'pick') picks += 1
      if (out.result === 'complete') {
        const yards = Math.min(out.yards, toGoal)
        if (yards >= snap.spec.distance || out.yards >= toGoal) firsts += 1
        if (yards >= 20) bigs += 1
      }
    }
    const n = Math.max(1, times.length)
    return {
      target,
      slot: runner.slot,
      route: ROUTES[runner.route].say,
      ball: now.type,
      ifThrown: now.outcome,
      firstPct: Math.round((firsts / n) * 100),
      bigPct: Math.round((bigs / n) * 100),
      pickPct: Math.round((picks / n) * 100),
      isBest: grade.best?.target === target,
      isYou: grade.slot === runner.slot && grade.type != null,
    }
  })
}

// ---------------------------------------------------------------- separation

/** Yards between a receiver and the nearest defender in coverage, before the ball is thrown. */
export function separation(snap: Snap, target: number, t: number): number {
  const at = offenseAt(snap, target, t)
  let near = Infinity
  snap.defense.forEach((d, k) => {
    if (d.role.kind === 'rush') return
    near = Math.min(near, dist(at, defenderAt(snap, k, t)))
  })
  return Number.isFinite(near) ? round1(near) : 0
}

export function separationSeries(snap: Snap, target: number): { t: number; sep: number }[] {
  const out: { t: number; sep: number }[] = []
  for (let t = 0; t <= snap.pressureT + 1e-6; t += 0.1) {
    out.push({ t: round1(t), sep: separation(snap, target, t) })
  }
  return out
}

/** Green when open, amber when tight, red when covered. */
export function sepTone(sep: number): 'open' | 'tight' | 'covered' {
  return sep >= 3 ? 'open' : sep >= 1.5 ? 'tight' : 'covered'
}

/** Where a throw lands, for drawing it. */
export function catchSpot(snap: Snap, target: number, type: ThrowType, at: number) {
  return planFlight(snap, target, type, at)
}

// ---------------------------------------------------------------- the day

export interface DayLine {
  att: number
  comp: number
  yds: number
  td: number
  int: number
  sacks: number
}

export function dayLine(grades: readonly Grade[]): DayLine {
  const line: DayLine = { att: 0, comp: 0, yds: 0, td: 0, int: 0, sacks: 0 }
  for (const g of grades) {
    if (g.outcome.result === 'sack') {
      line.sacks += 1
      continue
    }
    line.att += 1
    if (g.outcome.result === 'complete') {
      line.comp += 1
      line.yds += g.yards
      if (g.td) line.td += 1
    }
    if (g.outcome.result === 'pick') line.int += 1
  }
  return line
}

/** The NFL passer rating, 0 to 158.3. A day with no attempts rates 0. */
export function passerRating(line: Pick<DayLine, 'att' | 'comp' | 'yds' | 'td' | 'int'>): number {
  if (line.att <= 0) return 0
  const clamp = (n: number) => Math.min(2.375, Math.max(0, n))
  const a = clamp((line.comp / line.att - 0.3) * 5)
  const b = clamp((line.yds / line.att - 3) * 0.25)
  const c = clamp((line.td / line.att) * 20)
  const d = clamp(2.375 - (line.int / line.att) * 25)
  return round1(((a + b + c + d) / 6) * 100)
}

export type Medal = 'gold' | 'silver' | 'bronze' | null

export function medalFor(rating: number): Medal {
  if (rating >= 118) return 'gold'
  if (rating >= 90) return 'silver'
  if (rating >= 60) return 'bronze'
  return null
}

/** The day's rank, from the rating. */
export function rankFor(rating: number): string {
  if (rating >= PERFECT_RATING) return 'Perfect day'
  if (rating >= 130) return 'Franchise QB'
  if (rating >= 105) return 'Starter'
  if (rating >= 85) return 'Backup'
  if (rating >= 60) return 'Practice squad'
  return 'Camp arm'
}

export function oneLiner(medal: Medal, rating: number): string {
  if (rating >= PERFECT_RATING) return 'Not one throw to fix. Frame this one.'
  if (medal === 'gold') return 'Gold on the day. The defense felt that.'
  if (medal === 'silver') return 'Silver on the day. A couple of reads from gold.'
  if (medal === 'bronze') return 'Bronze on the day. The reads are coming.'
  return 'A tough day at the office. Tomorrow is five new snaps.'
}

/** One dot per snap, for the header and the share text. */
export type DotTone = 'perfect' | 'first' | 'complete' | 'miss' | 'pick' | 'sack'

export function dotTone(grade: Pick<Grade, 'total' | 'outcome' | 'first'>): DotTone {
  if (grade.outcome.result === 'pick') return 'pick'
  if (grade.outcome.result === 'sack') return 'sack'
  if (grade.total >= PERFECT) return 'perfect'
  if (grade.outcome.result !== 'complete') return 'miss'
  return grade.first ? 'first' : 'complete'
}

export const DOT_EMOJI: Record<DotTone, string> = {
  perfect: '🟨',
  first: '🟩',
  complete: '🟦',
  miss: '⬜',
  pick: '🟥',
  sack: '⬛',
}
