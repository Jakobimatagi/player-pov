import type { Grade } from './grade'

/**
 * Everyone's results, for "how did everyone else do". Each finished day sends one row with
 * the five snaps (who the ball went to and the points) and nothing about the player but a
 * random id kept on this device. The database adds them up; the page reads only the totals.
 *
 * Nothing here is shown until enough people have played the day, so the numbers mean
 * something. With no database (local dev, tests) it all quietly does nothing.
 */

/** Below this many players a day's numbers are hidden. */
export const MIN_PLAYERS = 25

export interface SnapStats {
  players: number
  perfect: number
  /** Throws by receiver slot, plus "away" and "sack". */
  targets: Record<string, number>
}

export interface DayStats {
  players: number
  snaps: SnapStats[]
  /** Day points in buckets of 20 (bucket 0 is -200 to -181), for percentiles. */
  histogram: Record<number, number>
  /** Sum of every player's day points, for the average. */
  pointsSum: number
}

export const HIST_FLOOR = -200
export const HIST_STEP = 20

export function histBucket(points: number): number {
  return Math.floor((points - HIST_FLOOR) / HIST_STEP)
}

/** Share of players whose day beat yours, as "top N%". Null when there is too little data. */
export function topPercent(stats: DayStats | null, points: number): number | null {
  if (stats == null || stats.players < MIN_PLAYERS) return null
  const mine = histBucket(points)
  let above = 0
  for (const [bucket, count] of Object.entries(stats.histogram)) {
    if (Number(bucket) > mine) above += count
  }
  return Math.max(1, Math.round((above / stats.players) * 100))
}

export function averagePoints(stats: DayStats | null): number | null {
  if (stats == null || stats.players < MIN_PLAYERS) return null
  return Math.round(stats.pointsSum / stats.players)
}

/** The snap's numbers, or null when too few people have played it to show them. */
export function snapStats(stats: DayStats | null, snap: number): SnapStats | null {
  const s = stats?.snaps[snap]
  return s != null && s.players >= MIN_PLAYERS ? s : null
}

export function mostThrown(s: SnapStats): { target: string; share: number } | null {
  let best: string | null = null
  let n = 0
  for (const [target, count] of Object.entries(s.targets)) {
    if (count > n) {
      best = target
      n = count
    }
  }
  return best == null
    ? null
    : { target: best, share: Math.round((n / Math.max(1, s.players)) * 100) }
}

const PLAYER_KEY = 'scheme-hq:daily-read-2d:player'

/** A random id for this browser, so one person counts once a day. It says nothing about who they are. */
export function playerId(): string | null {
  try {
    const store = window.localStorage
    let id = store.getItem(PLAYER_KEY)
    if (id == null) {
      id = crypto.randomUUID()
      store.setItem(PLAYER_KEY, id)
    }
    return id
  } catch {
    return null
  }
}

export function targetOf(grade: Grade): string {
  if (grade.outcome.result === 'sack') return 'sack'
  if (grade.outcome.result === 'away') return 'away'
  return grade.slot ?? 'away'
}

async function client() {
  try {
    const { supabase } = await import('../data/supabase')
    return supabase
  } catch {
    return null
  }
}

/** Sends a finished day once. Played-late days are not sent. */
export async function submitDay(day: string, grades: readonly Grade[]): Promise<void> {
  const player = playerId()
  if (player == null || grades.length !== 5) return
  const db = await client()
  if (db == null) return
  await db.from('daily_read_days').insert({
    day,
    player,
    targets: grades.map(targetOf),
    points: grades.map((g) => g.total),
  })
  // A second send for the same day is refused by the unique key, which is fine.
}

interface StatsRow {
  day: string
  players: number
  points_sum: number
  histogram: Record<string, number>
  snaps: { players: number; perfect: number; targets: Record<string, number> }[]
}

export async function fetchDayStats(day: string): Promise<DayStats | null> {
  const db = await client()
  if (db == null) return null
  const { data, error } = await db
    .from('daily_read_stats')
    .select('day, players, points_sum, histogram, snaps')
    .eq('day', day)
    .maybeSingle()
  if (error != null || data == null) return null
  const row = data as unknown as StatsRow
  const histogram: Record<number, number> = {}
  for (const [k, v] of Object.entries(row.histogram ?? {})) histogram[Number(k)] = Number(v)
  return {
    players: row.players,
    pointsSum: row.points_sum,
    histogram,
    snaps: (row.snaps ?? []).map((s) => ({
      players: s.players,
      perfect: s.perfect,
      targets: s.targets ?? {},
    })),
  }
}
