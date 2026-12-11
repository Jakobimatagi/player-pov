import { COVERAGES, type Coverage } from './field'
import { COVERAGE_RULES } from './rules'
import { CONCEPTS } from './plays'
import type { SnapSpec } from './engine'

/** Day one of the daily game. Its number counts up from here. */
export const DAILY_EPOCH = '2026-12-11'
export const SNAPS_PER_DAY = 5

/** FNV-1a: a string to a 32-bit seed. */
export function hashSeed(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** mulberry32: floats in [0, 1). */
export function createRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  const item = items[Math.floor(rng() * items.length)]
  if (item === undefined) throw new Error('pick from an empty list')
  return item
}

function shuffle<T>(rng: () => number, items: readonly T[]): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    const a = out[i] as T
    out[i] = out[j] as T
    out[j] = a
  }
  return out
}

/** The local calendar day as YYYY-MM-DD. */
export function dayKey(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** #1 on the first day. */
export function dayNumber(key: string): number {
  const a = Date.parse(`${DAILY_EPOCH}T00:00:00Z`)
  const b = Date.parse(`${key}T00:00:00Z`)
  return Math.round((b - a) / 86_400_000) + 1
}

const SITUATIONS: readonly [number, number][] = [
  [1, 10],
  [2, 7],
  [2, 4],
  [3, 3],
  [3, 6],
  [3, 9],
  [2, 12],
]

/** How often the generator does each thing, shared with the coverage odds the player sees. */
export const DISGUISE_CHANCE = 0.3
export const TELL_CHANCE = 0.6
export const PRESS_CHANCE = 0.5

/** How often a coverage brings one more rusher than usual. */
export function blitzChance(coverage: Coverage): number {
  if (coverage === 'cover0') return 1
  if (!COVERAGE_RULES[coverage].canBlitz) return 0
  return coverage === 'cover1' ? 0.5 : 0.35
}

function snapFrom(rng: () => number, coverage: Coverage, conceptId: string): SnapSpec {
  const [down, distance] = pick(rng, SITUATIONS)
  const blitz = blitzChance(coverage)
  return {
    conceptId,
    mirror: rng() < 0.5,
    coverage,
    disguise: rng() < DISGUISE_CHANCE,
    blitz: blitz >= 1 ? true : blitz <= 0 ? false : rng() < blitz,
    blitzStrong: rng() < 0.5,
    tell: rng() < TELL_CHANCE,
    press: rng() < PRESS_CHANCE,
    down,
    distance,
  }
}

/**
 * The day's five snaps. Everyone gets the same ones: they come only from the date. The
 * first four are four different coverages and the fifth repeats one, so the last call
 * can't be made by counting.
 */
export function dailySnaps(key: string): SnapSpec[] {
  const rng = createRng(hashSeed(`daily-read-2d:${key}`))
  const coverages = shuffle(rng, COVERAGES).slice(0, SNAPS_PER_DAY - 1)
  coverages.push(pick(rng, COVERAGES))
  const concepts = shuffle(rng, CONCEPTS)
  // Field position comes from its own seed, so adding it left every day's snaps as they were.
  const field = createRng(hashSeed(`daily-read-2d:field:${key}`))
  return coverages.map((coverage, i) =>
    withFieldPosition(
      snapFrom(rng, coverage, (concepts[i % concepts.length] ?? CONCEPTS[0])?.id ?? 'smash'),
      field,
    ),
  )
}

export function practiceSnap(rng: () => number, only: Coverage | null = null): SnapSpec {
  return withFieldPosition(snapFrom(rng, only ?? pick(rng, COVERAGES), pick(rng, CONCEPTS).id), rng)
}

/** Yards to the goal line a snap can start from: some in the red zone, most further out. */
const TO_GOAL = [11, 14, 17, 21, 26, 32, 38, 45, 52, 60, 68] as const

export function withFieldPosition(spec: SnapSpec, rng: () => number): SnapSpec {
  const fits = TO_GOAL.filter((yards) => yards >= spec.distance + 4)
  return { ...spec, toGoal: pick(rng, fits.length > 0 ? fits : [60]) }
}

/** Yards to go to the goal line, with midfield for snaps that never had one. */
export function toGoalOf(spec: SnapSpec): number {
  return spec.toGoal ?? 50
}

/** Where the ball is, the way a broadcast says it: "their 17", "own 35", "midfield". */
export function spotText(spec: SnapSpec): string {
  const toGoal = toGoalOf(spec)
  if (toGoal === 50) return 'Midfield'
  return toGoal < 50 ? `Their ${toGoal}` : `Own ${100 - toGoal}`
}

/** The day before, as YYYY-MM-DD. */
export function previousDay(key: string): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
}
