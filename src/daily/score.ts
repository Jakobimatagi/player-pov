import type { Coverage, ThrowType } from './field'
import { type Outcome, resolveThrow, type Result, type Snap } from './engine'
import { ROUTES } from './plays'
import { dayNumber, SNAPS_PER_DAY } from './daily'

/**
 * Points for one snap, out of 100:
 * a completion is 40, moving the chains adds 15 and every yard adds one, up to 25;
 * calling the coverage before the snap adds 10, and throwing the best ball adds 10.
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

/** Close enough to the best ball counts as the right read. */
const READ_SLACK = 4

export interface SnapResult {
  result: Result
  yards: number
  first: boolean
  coverage: Coverage
  call: Coverage | null
  read: boolean
  /** The best ball at the moment of the throw, in words. */
  best: string
  play: number
  callPoints: number
  readPoints: number
  total: number
}

export function describeOption(snap: Snap, option: Option): string {
  const runner = snap.offense[option.target]
  if (runner == null) return ''
  return `${runner.slot} on the ${ROUTES[runner.route].say}, ${option.type}`
}

/**
 * Scores a snap. `t` is when the ball came out, or when the sack landed; a throw away
 * is judged against the throws that were there at that moment.
 */
export function scoreSnap(
  snap: Snap,
  outcome: Outcome,
  t: number,
  call: Coverage | null,
  thrown: { target: number; type: ThrowType } | null,
): SnapResult {
  const distance = snap.spec.distance
  const play = playPoints(outcome, distance)
  const all = options(snap, Math.min(t, snap.pressureT - 0.05))
  const top = all[0]
  const mine = outcome.result === 'sack' ? -Infinity : value(outcome, distance)
  const read = top == null ? outcome.result !== 'sack' : mine >= top.value - READ_SLACK
  const callPoints = call === snap.spec.coverage ? 10 : 0
  const readPoints = read ? 10 : 0
  void thrown
  return {
    result: outcome.result,
    yards: outcome.yards,
    first: outcome.result === 'complete' && outcome.yards >= distance,
    coverage: snap.spec.coverage,
    call,
    read,
    best: top != null && top.value > 10 ? describeOption(snap, top) : 'throw it away',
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
    `Best ball ${reads}/${results.length}`,
    DAILY_URL,
  ].join('\n')
}
