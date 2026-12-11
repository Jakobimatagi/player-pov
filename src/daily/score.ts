import type { Coverage, ThrowType } from './field'
import { type Outcome, resolveThrow, type Result, type Snap } from './engine'
import { ROUTES, type Slot } from './plays'
import { readFor } from './rules'
import { dayNumber, SNAPS_PER_DAY } from './daily'

/**
 * Points for one snap, out of 100:
 * a completion is 40, moving the chains adds 15 and every yard adds one, up to 25;
 * calling the coverage before the snap adds 10, and making the right read adds 10. The
 * right read comes from the read rules for the play against that coverage.
 * Throwing it away is worth 10, a pass broken up 5, a pick or a sack nothing.
 */
export const SNAP_MAX = 100

export function playPoints(outcome: Outcome, distance: number): number {
  switch (outcome.result) {
    case 'complete':
      return 40 + (outcome.yards >= distance ? 15 : 0) + Math.min(25, Math.max(0, outcome.yards))
    case 'away':
      return 10
    case 'breakup':
    case 'tipped':
      return 5
    default:
      return 0
  }
}

/** How good a throw would have been, for finding the best one. A pick costs a lot. */
function value(outcome: Outcome, distance: number): number {
  return outcome.result === 'pick' ? -40 : playPoints(outcome, distance)
}

export interface Option {
  target: number
  type: ThrowType
  outcome: Outcome
  value: number
}

/** Every throw the QB had at that moment, best first. */
export function options(snap: Snap, t: number): Option[] {
  const out: Option[] = []
  for (const target of snap.eligible) {
    for (const type of ['bullet', 'touch'] as const) {
      const outcome = resolveThrow(snap, target, type, t)
      out.push({ target, type, outcome, value: value(outcome, snap.spec.distance) })
    }
  }
  return out.sort((a, b) => b.value - a.value)
}

export interface SnapResult {
  result: Result
  yards: number
  first: boolean
  coverage: Coverage
  call: Coverage | null
  /** The throw matched the read rules. */
  read: boolean
  /** Whom the quarterback reads on this play against this coverage. */
  key: string
  /** The right throw, in words. */
  answer: string
  /** Why it is the right throw. */
  why: string
  play: number
  callPoints: number
  readPoints: number
  total: number
}

export function describeOption(snap: Snap, option: Pick<Option, 'target' | 'type'>): string {
  const runner = snap.offense[option.target]
  if (runner == null) return ''
  return `${runner.slot} on the ${ROUTES[runner.route].say}, ${option.type}`
}

/** The right throws for this snap that the quarterback actually has, best first. */
export function rightThrows(snap: Snap): { slots: Slot[]; key: string; why: string } {
  const rule = readFor(
    snap.spec.conceptId,
    snap.spec.coverage,
    snap.freeRushers > 0,
    snap.spec.mirror,
  )
  const open = new Set(snap.eligible.map((i) => (snap.offense[i] as Snap['offense'][number]).slot))
  return { slots: rule.throw.filter((slot) => open.has(slot)), key: rule.key, why: rule.why }
}

function answerText(snap: Snap, slots: readonly Slot[]): string {
  if (slots.length === 0) return 'throw it away'
  return slots
    .map((slot) => {
      const runner = snap.offense.find((r) => r.slot === slot)
      return runner == null ? slot : `${slot} on the ${ROUTES[runner.route].say}`
    })
    .join(' or ')
}

/**
 * Scores a snap. The read is graded from the read rules: the right throw is the one the
 * rules give for this play against this coverage, or the hot throw when a rusher came
 * free. A sack is never the right read.
 */
export function scoreSnap(
  snap: Snap,
  outcome: Outcome,
  call: Coverage | null,
  thrown: { target: number; type: ThrowType } | null,
): SnapResult {
  const distance = snap.spec.distance
  const play = playPoints(outcome, distance)
  const right = rightThrows(snap)
  const slot = thrown == null ? null : (snap.offense[thrown.target]?.slot ?? null)
  const read =
    outcome.result !== 'sack' &&
    (right.slots.length === 0
      ? outcome.result === 'away'
      : slot != null && right.slots.includes(slot))
  const callPoints = call === snap.spec.coverage ? 10 : 0
  const readPoints = read ? 10 : 0
  return {
    result: outcome.result,
    yards: outcome.yards,
    first: outcome.result === 'complete' && outcome.yards >= distance,
    coverage: snap.spec.coverage,
    call,
    read,
    key: right.key,
    answer: answerText(snap, right.slots),
    why: right.why,
    play,
    callPoints,
    readPoints,
    total: play + callPoints + readPoints,
  }
}

export function headline(result: SnapResult): string {
  switch (result.result) {
    case 'complete':
      return result.first
        ? `Complete for ${result.yards} yards and a first down`
        : `Complete for ${result.yards} yards`
    case 'breakup':
      return 'Incomplete, broken up'
    case 'tipped':
      return 'Tipped at the line of the throw and incomplete'
    case 'pick':
      return 'Intercepted'
    case 'sack':
      return 'Sacked'
    case 'away':
      return 'Thrown away'
  }
}

// ---------------------------------------------------------------- the day on this device

export interface DayRecord {
  day: string
  results: SnapResult[]
}

const PREFIX = 'scheme-hq:daily-read-2d:v1:'

export const DAILY_URL = 'https://www.schemehq.app/daily'

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function loadDay(day: string): DayRecord | null {
  const raw = storage()?.getItem(PREFIX + day)
  if (raw == null) return null
  try {
    const parsed = JSON.parse(raw) as DayRecord
    return Array.isArray(parsed.results) ? parsed : null
  } catch {
    return null
  }
}

export function saveDay(record: DayRecord): void {
  try {
    storage()?.setItem(PREFIX + record.day, JSON.stringify(record))
  } catch {
    // Private windows can refuse storage. The game still plays.
  }
}

export function dayTotal(results: readonly SnapResult[]): number {
  return results.reduce((sum, r) => sum + r.total, 0)
}

function previousDay(key: string): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
}

function isFinished(day: string): boolean {
  return (loadDay(day)?.results.length ?? 0) >= SNAPS_PER_DAY
}

/** Finished days in a row, ending today or yesterday. */
export function streak(today: string, finished: (day: string) => boolean = isFinished): number {
  let day = finished(today) ? today : previousDay(today)
  let count = 0
  while (finished(day)) {
    count += 1
    day = previousDay(day)
  }
  return count
}

/** One square per snap. */
export function square(result: SnapResult): string {
  if (result.result === 'pick') return '🟥'
  if (result.result === 'sack') return '⬛'
  if (result.result !== 'complete') return '⬜'
  return result.first ? '🟩' : '🟨'
}

export function shareText(day: string, results: readonly SnapResult[]): string {
  const reads = results.filter((r) => r.read).length
  return [
    `Daily Read #${dayNumber(day)}: ${dayTotal(results)}/${SNAPS_PER_DAY * SNAP_MAX}`,
    results.map(square).join(''),
    `Right reads ${reads}/${results.length}`,
    DAILY_URL,
  ].join('\n')
}
