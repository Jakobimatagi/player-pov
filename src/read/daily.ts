import { CONCEPTS, buildConcept } from './concepts'
import { COVERAGES, type Coverage } from './coverages'
import { createRng, hashSeed, pick, shuffle } from './rng'
import type { SnapSpec } from './sim'

/** Day one of the daily game. Its number counts up from here. */
export const DAILY_EPOCH = '2026-12-11'

export const SNAPS_PER_DAY = 5

/** The local calendar day as YYYY-MM-DD. */
export function dayKey(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function isDayKey(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
}

/** #1 on the first day. */
export function dayNumber(key: string): number {
  const a = Date.parse(`${DAILY_EPOCH}T00:00:00Z`)
  const b = Date.parse(`${key}T00:00:00Z`)
  return Math.round((b - a) / 86_400_000) + 1
}

export interface DailySnap {
  conceptId: string
  coverage: Coverage
  disguise: boolean
  mirror: boolean
  flavor: number
}

/**
 * The day's five snaps. Everyone gets the same ones: they come only from the date.
 * Each coverage shows up at least once in the first four, and the fifth is a repeat,
 * so the last call can't be made by counting.
 */
export function dailySnaps(key: string): DailySnap[] {
  const rng = createRng(hashSeed(`daily-read:${key}`))
  const coverages = shuffle(rng, COVERAGES).slice(0, SNAPS_PER_DAY - 1)
  coverages.push(pick(rng, COVERAGES))
  const concepts = shuffle(rng, CONCEPTS)
  return coverages.map((coverage, i) => ({
    conceptId: (concepts[i % concepts.length] ?? CONCEPTS[0])?.id ?? 'smash',
    coverage,
    disguise: rng() < 0.35,
    mirror: rng() < 0.5,
    flavor: rng(),
  }))
}

/** A random snap for practice, optionally only one coverage. */
export function practiceSnap(rng: () => number, only?: Coverage | null): DailySnap {
  return {
    conceptId: pick(rng, CONCEPTS).id,
    coverage: only ?? pick(rng, COVERAGES),
    disguise: rng() < 0.35,
    mirror: rng() < 0.5,
    flavor: rng(),
  }
}

export function specFor(snap: DailySnap): SnapSpec {
  const concept = CONCEPTS.find((item) => item.id === snap.conceptId) ?? CONCEPTS[0]
  if (concept == null) throw new Error('no concepts')
  return {
    offense: buildConcept(concept, { mirror: snap.mirror }),
    coverage: snap.coverage,
    disguise: snap.disguise,
    flavor: snap.flavor,
  }
}
