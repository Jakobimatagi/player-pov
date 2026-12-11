import { dailySnaps, dayNumber, previousDay, SNAPS_PER_DAY } from './daily'
import type { SnapSpec } from './engine'
import {
  dayLine,
  DOT_EMOJI,
  dotTone,
  type Grade,
  gradeSnap,
  passerRating,
  PERFECT,
  type SnapChoice,
  snapFor,
} from './grade'
import { DAILY_URL } from './score'

/**
 * The day on this device. Only the choices are kept: grading is deterministic, so the
 * grades are worked out again on load and always match the current grader.
 */
export interface DayRecordV2 {
  day: string
  choices: SnapChoice[]
  /** Played after its own day, from "play yesterday's five". Late days don't count toward a streak. */
  late?: boolean
  /** Kept when the day is finished, so the season adds up without grading every day again. */
  summary?: DaySummary
}

const PREFIX = 'scheme-hq:daily-read-2d:v2:'
const PREFS = 'scheme-hq:daily-read-2d:prefs'

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function loadRecord(day: string): DayRecordV2 | null {
  const raw = storage()?.getItem(PREFIX + day)
  if (raw == null) return null
  try {
    const parsed = JSON.parse(raw) as DayRecordV2
    return Array.isArray(parsed.choices) ? parsed : null
  } catch {
    return null
  }
}

export function saveRecord(record: DayRecordV2): void {
  try {
    storage()?.setItem(PREFIX + record.day, JSON.stringify(record))
  } catch {
    // Private windows can refuse storage. The game still plays.
  }
}

export interface PlayedSnap {
  spec: SnapSpec
  choice: SnapChoice
  grade: Grade
}

/** Grades a saved day again from its choices. */
export function replayDay(day: string, choices: readonly SnapChoice[]): PlayedSnap[] {
  const specs = dailySnaps(day)
  const out: PlayedSnap[] = []
  choices.forEach((choice, i) => {
    const spec = specs[i]
    if (spec == null) return
    out.push({ spec, choice, grade: gradeSnap(snapFor(spec, choice), choice) })
  })
  return out
}

export interface DaySummary {
  rating: number
  points: number
  perfects: number
  reads: number
  picks: number
}

export function summarize(grades: readonly Grade[]): DaySummary {
  return {
    rating: passerRating(dayLine(grades)),
    points: grades.reduce((sum, g) => sum + g.total, 0),
    perfects: grades.filter((g) => g.total >= PERFECT).length,
    reads: grades.filter((g) => g.read).length,
    picks: grades.filter((g) => g.outcome.result === 'pick').length,
  }
}

function isFinishedOnTime(day: string): boolean {
  const record = loadRecord(day)
  return record != null && record.late !== true && record.choices.length >= SNAPS_PER_DAY
}

/** Finished days in a row, ending today or yesterday. Days played late don't count. */
export function streakFrom(today: string, finished: (day: string) => boolean = isFinishedOnTime) {
  let day = finished(today) ? today : previousDay(today)
  let count = 0
  while (finished(day)) {
    count += 1
    day = previousDay(day)
  }
  return count
}

export interface Season {
  played: number
  streak: number
  bestStreak: number
  bestRating: number
  perfects: number
}

/** Every finished day on this device, back to day one. */
export function season(today: string): Season {
  const s: Season = {
    played: 0,
    streak: streakFrom(today),
    bestStreak: 0,
    bestRating: 0,
    perfects: 0,
  }
  let run = 0
  for (let day = today, n = dayNumber(today); n >= 1; n -= 1, day = previousDay(day)) {
    const record = loadRecord(day)
    if (record == null || record.choices.length < SNAPS_PER_DAY) {
      run = 0
      continue
    }
    s.played += 1
    const sum = record.summary ?? summarize(replayDay(day, record.choices).map((p) => p.grade))
    s.bestRating = Math.max(s.bestRating, sum.rating)
    s.perfects += sum.perfects
    run = record.late === true ? 0 : run + 1
    s.bestStreak = Math.max(s.bestStreak, run)
  }
  s.bestStreak = Math.max(s.bestStreak, s.streak)
  return s
}

// ---------------------------------------------------------------- the locker

/** Streak rewards. They change how your quarterback looks on the field and nothing else. */
export const LOCKER = [
  { days: 0, id: 'rookie', name: 'Rookie lid', say: 'Where everyone starts.' },
  {
    days: 3,
    id: 'chalk',
    name: 'Chalk stripe',
    say: 'Three days in a row. A white stripe down the middle.',
  },
  { days: 7, id: 'pylon', name: 'Pylon orange', say: 'A full week. Orange from the facemask up.' },
  { days: 14, id: 'navy', name: 'Night game navy', say: 'Two weeks. Navy shell, gold stripe.' },
  { days: 21, id: 'gold', name: 'Gold standard', say: 'Three weeks. A gold shell.' },
  {
    days: 30,
    id: 'film',
    name: 'Film room',
    say: 'A month of reads. Chalk shell with orange lines.',
  },
  { days: 100, id: 'hundred', name: 'Hundred club', say: '100 days. A gold ring around the lid.' },
  {
    days: 365,
    id: 'year',
    name: 'Every snap of the year',
    say: 'A full year without missing a day.',
  },
] as const

export type LockerId = (typeof LOCKER)[number]['id']

export interface Prefs {
  wearing: LockerId
  /** Seen How to play at least once. */
  onboarded: boolean
}

export function loadPrefs(): Prefs {
  try {
    const raw = storage()?.getItem(PREFS)
    if (raw != null)
      return { wearing: 'rookie', onboarded: false, ...(JSON.parse(raw) as Partial<Prefs>) }
  } catch {
    // fall through
  }
  return { wearing: 'rookie', onboarded: false }
}

export function savePrefs(prefs: Prefs): void {
  try {
    storage()?.setItem(PREFS, JSON.stringify(prefs))
  } catch {
    // ignore
  }
}

/** The next locker item to unlock, and how many days to go. */
export function nextUnlock(
  bestStreak: number,
): { item: (typeof LOCKER)[number]; toGo: number } | null {
  const item = LOCKER.find((entry) => entry.days > bestStreak)
  return item == null ? null : { item, toGo: item.days - bestStreak }
}

// ---------------------------------------------------------------- sharing

export function shareTextV2(day: string, grades: readonly Grade[]): string {
  const sum = summarize(grades)
  return [
    `Daily Read No. ${dayNumber(day)}: ${sum.rating.toFixed(1)} passer rating`,
    grades.map((g) => DOT_EMOJI[dotTone(g)]).join(''),
    `${sum.reads}/${grades.length} right reads, ${sum.perfects} perfect ${sum.perfects === 1 ? 'snap' : 'snaps'}`,
    DAILY_URL,
  ].join('\n')
}

/** Milliseconds to the next local midnight, when the next five open. */
export function msToMidnight(now: Date = new Date()): number {
  const next = new Date(now)
  next.setHours(24, 0, 0, 0)
  return next.getTime() - now.getTime()
}

export function countdownText(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h > 0 ? `${h}h ${m}m` : `${m}m`
}
