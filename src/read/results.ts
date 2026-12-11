import { dayNumber, SNAPS_PER_DAY } from './daily'
import { SNAP_MAX, type SnapScore } from './score'

/** What one day's game left behind, kept on this device. */
export interface DayResult {
  day: string
  scores: SnapScore[]
}

const PREFIX = 'scheme-hq:daily-read:v1:'

export const DAILY_URL = 'https://www.schemehq.app/daily'

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function loadDay(day: string): DayResult | null {
  const raw = storage()?.getItem(PREFIX + day)
  if (raw == null) return null
  try {
    const parsed = JSON.parse(raw) as DayResult
    return Array.isArray(parsed.scores) ? parsed : null
  } catch {
    return null
  }
}

export function saveDay(result: DayResult): void {
  try {
    storage()?.setItem(PREFIX + result.day, JSON.stringify(result))
  } catch {
    // Private windows can refuse storage. The game still plays.
  }
}

export function dayTotal(scores: readonly SnapScore[]): number {
  return scores.reduce((sum, score) => sum + score.total, 0)
}

function previousDay(key: string): string {
  const time = Date.parse(`${key}T00:00:00Z`) - 86_400_000
  return new Date(time).toISOString().slice(0, 10)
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

function isFinished(day: string): boolean {
  return (loadDay(day)?.scores.length ?? 0) >= SNAPS_PER_DAY
}

/** One square per snap: how good it was, at a glance. */
export function square(score: SnapScore): string {
  const share = score.total / SNAP_MAX
  if (share >= 0.8) return '🟩'
  if (share >= 0.5) return '🟨'
  if (share > 0) return '🟧'
  return '🟥'
}

export function shareText(day: string, scores: readonly SnapScore[]): string {
  const total = dayTotal(scores)
  const reads = scores.filter((score) => score.read > 0).length
  const calls = scores.filter((score) => score.call > 0).length
  return [
    `Daily Read #${dayNumber(day)}: ${total}/${SNAPS_PER_DAY * SNAP_MAX}`,
    scores.map(square).join(''),
    `Right reads ${reads}/${scores.length}, coverages ${calls}/${scores.length}`,
    DAILY_URL,
  ].join('\n')
}
