/**
 * Taps to chart a play (issue #106's measure): every press on the clip, its panel and the
 * editor while charting one clip, recorded when the play is saved. Kept on this computer
 * (localStorage), split by how the play was charted, so the median before (by hand) and after
 * (tracked) can be read off the chart page.
 */

export type ChartMode = 'hand' | 'tracked'

export interface TapEntry {
  clipId: string
  mode: ChartMode
  taps: number
  at: string
}

const KEY = 'schemehq.chartTaps.v1'
const MAX = 500

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function store(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function readTapLog(storage: StorageLike | null = store()): TapEntry[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter(
          (e): e is TapEntry =>
            typeof e === 'object' &&
            e != null &&
            typeof (e as TapEntry).taps === 'number' &&
            ((e as TapEntry).mode === 'hand' || (e as TapEntry).mode === 'tracked'),
        )
      : []
  } catch {
    return []
  }
}

export function recordTaps(entry: Omit<TapEntry, 'at'>, storage: StorageLike | null = store()) {
  if (storage == null || entry.taps <= 0) return
  const log = [...readTapLog(storage), { ...entry, at: new Date().toISOString() }].slice(-MAX)
  try {
    storage.setItem(KEY, JSON.stringify(log))
  } catch {
    // Storage full or blocked: the count is a measurement aid, not something to fail a save on.
  }
}

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const s = [...values].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

export interface TapStats {
  hand: { median: number | null; plays: number }
  tracked: { median: number | null; plays: number }
}

/**
 * Median taps per play by mode. Each save records the presses since the last one, so a clip's
 * saves are added up: one play, however many times it was saved.
 */
export function tapStats(log: readonly TapEntry[]): TapStats {
  const perPlay = new Map<string, { mode: ChartMode; taps: number }>()
  for (const e of log) {
    const key = `${e.clipId}:${e.mode}`
    perPlay.set(key, { mode: e.mode, taps: (perPlay.get(key)?.taps ?? 0) + e.taps })
  }
  const by = (mode: ChartMode) =>
    [...perPlay.values()].filter((e) => e.mode === mode).map((e) => e.taps)
  const hand = by('hand')
  const tracked = by('tracked')
  return {
    hand: { median: median(hand), plays: hand.length },
    tracked: { median: median(tracked), plays: tracked.length },
  }
}
