import { COVERAGES, type Coverage } from './field'
import { COVERAGE_RULES, readFor } from './rules'
import { CONCEPTS, type Slot } from './plays'
import { endLineOf, lineSnap, resolveThrow, type SnapSpec } from './engine'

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

/** Downs and distances from the first days, kept so those days replay the same. */
const SITUATIONS_V1: readonly [number, number][] = [
  [1, 10],
  [2, 7],
  [2, 4],
  [3, 3],
  [3, 6],
  [3, 9],
  [2, 12],
]

const SITUATIONS: readonly [number, number][] = [
  [1, 10],
  [1, 5],
  [1, 15],
  [2, 2],
  [2, 4],
  [2, 7],
  [2, 10],
  [2, 12],
  [3, 1],
  [3, 3],
  [3, 5],
  [3, 6],
  [3, 8],
  [3, 9],
  [3, 12],
  [3, 15],
  [4, 2],
  [4, 5],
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

function snapFrom(
  rng: () => number,
  coverage: Coverage,
  conceptId: string,
  situations: readonly (readonly [number, number])[] = SITUATIONS,
): SnapSpec {
  const [down, distance] = pick(rng, situations)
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
 * The first day made from the bigger pool of plays and looks, with the repeat guard. Days
 * before it keep the snaps people already played, so saved days and everyone's numbers for
 * them stay the same.
 */
export const POOL_V2_FROM = '2026-12-13'

/** The same play against the same coverage never comes back within this many days. */
export const REPEAT_DAYS = 14

/** Coverages and plays as they were before the bigger pool, in their old order. */
const COVERAGES_V1: readonly Coverage[] = [
  'cover0',
  'cover1',
  'cover2',
  'cover2man',
  'tampa2',
  'cover3',
  'cover4',
]
const CONCEPTS_V1 = ['smash', 'stick', 'flood', 'drive', 'verts', 'curl-flat', 'slant-flat']

function dailySnapsV1(key: string): SnapSpec[] {
  const rng = createRng(hashSeed(`daily-read-2d:${key}`))
  const coverages = shuffle(rng, COVERAGES_V1).slice(0, SNAPS_PER_DAY - 1)
  coverages.push(pick(rng, COVERAGES_V1))
  const concepts = shuffle(rng, CONCEPTS_V1)
  // Field position comes from its own seed, so adding it left every day's snaps as they were.
  const field = createRng(hashSeed(`daily-read-2d:field:${key}`))
  return coverages.map((coverage, i) =>
    withFieldPosition(
      snapFrom(rng, coverage, concepts[i % concepts.length] ?? 'smash', SITUATIONS_V1),
      field,
      TO_GOAL_V1,
      false,
    ),
  )
}

/** A day's plays and coverages, in order. */
type DayPlan = { coverage: Coverage; conceptId: string }[]

const pairKey = (conceptId: string, coverage: Coverage) => `${conceptId}|${coverage}`

/** Every day's plan from POOL_V2_FROM on, worked out once and in order, for the guard. */
const plans: DayPlan[] = []
/** The last day each play and coverage pair ran, counted from POOL_V2_FROM. */
const lastSeen = new Map<string, number>()

function addDays(key: string, days: number): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** How many fresh coverage draws a day may try before it settles for the oldest pairs. */
const PLAN_TRIES = 40

/**
 * Plays for the day's coverages, one each and all different, with every pair fresh: not
 * seen for REPEAT_DAYS days. With strict on, a play that ran yesterday sits out too.
 */
function assign(
  coverages: readonly Coverage[],
  order: readonly string[],
  fresh: (id: string, coverage: Coverage) => boolean,
  yesterday: ReadonlySet<string>,
  strict: boolean,
): string[] | null {
  const out: string[] = []
  const used = new Set<string>()
  const go = (i: number): boolean => {
    const coverage = coverages[i]
    if (coverage == null) return true
    for (const id of order) {
      if (used.has(id) || !fresh(id, coverage) || (strict && yesterday.has(id))) continue
      used.add(id)
      out.push(id)
      if (go(i + 1)) return true
      used.delete(id)
      out.pop()
    }
    return false
  }
  return go(0) ? out : null
}

function planFor(index: number): DayPlan {
  while (plans.length <= index) {
    const day = plans.length
    const rng = createRng(hashSeed(`daily-read-2d:v2:plan:${addDays(POOL_V2_FROM, day)}`))
    const yesterday = new Set((plans[day - 1] ?? []).map((p) => p.conceptId))
    const ago = (id: string, coverage: Coverage) =>
      day - (lastSeen.get(pairKey(id, coverage)) ?? -Infinity)
    const fresh = (id: string, coverage: Coverage) => ago(id, coverage) > REPEAT_DAYS
    // A few draws of the day's coverages and play order, tried in turn: first for a plan
    // where every pair is fresh and no play repeats from yesterday, then for any fresh plan.
    const draws = Array.from({ length: PLAN_TRIES }, () => {
      const coverages = shuffle(rng, COVERAGES).slice(0, SNAPS_PER_DAY - 1)
      coverages.push(pick(rng, COVERAGES))
      const order = shuffle(
        rng,
        CONCEPTS.map((c) => c.id),
      )
      return { coverages, order }
    })
    let plan: DayPlan | null = null
    for (const strict of [true, false]) {
      for (const { coverages, order } of draws) {
        const ids = assign(coverages, order, fresh, yesterday, strict)
        if (ids == null) continue
        plan = coverages.map((coverage, i) => ({ coverage, conceptId: ids[i] ?? 'smash' }))
        break
      }
      if (plan != null) break
    }
    const { coverages, order } = draws[0] as (typeof draws)[number]
    if (plan == null) {
      // Nothing fresh fits: take the pairs seen longest ago.
      const used = new Set<string>()
      plan = coverages.map((coverage) => {
        const conceptId =
          order
            .filter((id) => !used.has(id))
            .sort((a, b) => ago(b, coverage) - ago(a, coverage))[0] ?? 'smash'
        used.add(conceptId)
        return { coverage, conceptId }
      })
    }
    for (const p of plan) lastSeen.set(pairKey(p.conceptId, p.coverage), day)
    plans.push(plan)
  }
  return plans[index] as DayPlan
}

/**
 * The day's five snaps. Everyone gets the same ones: they come only from the date. The
 * first four are four different coverages and the fifth repeats one, so the last call
 * can't be made by counting. The five plays are all different, the same play never comes
 * back against the same coverage within REPEAT_DAYS days, and a play run yesterday sits
 * out today when another one fits.
 */
export function dailySnaps(key: string): SnapSpec[] {
  if (key < POOL_V2_FROM) return dailySnapsV1(key)
  const plan = planFor(dayNumber(key) - dayNumber(POOL_V2_FROM))
  const rng = createRng(hashSeed(`daily-read-2d:v2:${key}`))
  const field = createRng(hashSeed(`daily-read-2d:field:${key}`))
  return plan.map(({ coverage, conceptId }) =>
    withFieldPosition(snapFrom(rng, coverage, conceptId), field),
  )
}

/**
 * A practice snap. Pass the snaps already played and it steers clear of the same play
 * against the same coverage, and of the same play twice in a row, while it can.
 */
export function practiceSnap(
  rng: () => number,
  only: Coverage | null = null,
  recent: readonly Pick<SnapSpec, 'conceptId' | 'coverage'>[] = [],
): SnapSpec {
  const coverage = only ?? pick(rng, COVERAGES)
  const seen = new Set(recent.map((r) => pairKey(r.conceptId, r.coverage)))
  const last = recent[recent.length - 1]?.conceptId
  const ids = CONCEPTS.map((c) => c.id)
  const fits = ids.filter((id) => !seen.has(pairKey(id, coverage)) && id !== last)
  const conceptId = pick(rng, fits.length > 0 ? fits : ids.filter((id) => id !== last))
  return withFieldPosition(snapFrom(rng, coverage, conceptId), rng)
}

/**
 * A snap for the guided first run, from the first pool of plays, so the coaching tips
 * written for those snaps still fit them.
 */
export function guidedSnap(rng: () => number, coverage: Coverage): SnapSpec {
  const conceptId = pick(rng, CONCEPTS_V1)
  // The same spot as before, on a field that now ends at the back of the end zone.
  const open = withFieldPosition(
    snapFrom(rng, coverage, conceptId, SITUATIONS_V1),
    rng,
    TO_GOAL_V1,
    false,
  )
  return { ...open, bounded: true }
}

/** Yards to the goal line a snap can start from: some in the red zone, most further out. */
const TO_GOAL_V1 = [11, 14, 17, 21, 26, 32, 38, 45, 52, 60, 68] as const
export const TO_GOAL = [
  3, 5, 7, 9, 11, 13, 14, 17, 19, 21, 24, 26, 29, 32, 35, 38, 41, 45, 48, 52, 56, 60, 64, 68, 72,
  77,
] as const

/** Inside this, any down can be goal to go. */
const GOAL_TO_GO = 10

/**
 * Put the snap somewhere on the field. On a bounded field the end line is ten yards past the
 * goal line and nobody runs past it, so a spot near the goal line only gets a play whose read
 * still works there. Inside the 10 the snap can be goal to go. The first pools played on an
 * open field, so their saved results stay as they were.
 */
export function withFieldPosition(
  spec: SnapSpec,
  rng: () => number,
  spots: readonly number[] = TO_GOAL,
  bounded = true,
): SnapSpec {
  if (!bounded) {
    const fits = spots.filter((yards) => yards >= spec.distance + 4)
    return { ...spec, toGoal: pick(rng, fits.length > 0 ? fits : [60]) }
  }
  const placed = (toGoal: number): SnapSpec =>
    toGoal <= GOAL_TO_GO && toGoal < spec.distance + 4
      ? { ...spec, distance: toGoal, toGoal, bounded }
      : { ...spec, toGoal, bounded }
  let fits = spots.filter((yards) => yards >= spec.distance + 4 || yards <= GOAL_TO_GO)
  if (fits.length === 0) fits = [60]
  while (fits.length > 1) {
    const toGoal = pick(rng, fits)
    const next = placed(toGoal)
    if (readHolds(next)) return next
    fits = fits.filter((yards) => yards !== toGoal)
  }
  return placed(fits[0] ?? 60)
}

/** Past this far out, the end line is deeper than any throw in the game. */
export const END_LINE_REACH = 40
const READ_TIMES = Array.from({ length: 22 }, (_, i) => 0.6 + i * 0.1)

/**
 * The spots where the end line takes the right read away on a plain look, by play, coverage
 * and side ("m" for mirrored). Two deep routes run out of room: verts loses its seams against
 * two high safeties inside the 10, and smash loses the corner route against Cover 2 and Tampa 2
 * between the 13 and the 17. A test checks this list against the engine.
 */
export const END_LINE_SKIPS: Readonly<Record<string, readonly number[]>> = {
  'smash:cover2:-': [13, 14, 17],
  'smash:cover2:m': [13, 14, 17],
  'smash:tampa2:-': [13, 14, 17],
  'smash:tampa2:m': [13, 14, 17],
  'verts:cover2:-': [7, 9],
  'verts:cover2:m': [7, 9],
  'verts:cover6:-': [5, 7, 9],
  'verts:cover6:m': [7, 9],
}

/**
 * The play's right read still completes from this spot. Near the goal line the end line can
 * take a deep route away, and then the snap goes somewhere else on the field.
 */
export function readHolds(spec: SnapSpec): boolean {
  const end = endLineOf(spec)
  if (end == null || end - 10 > END_LINE_REACH) return true
  const skips = END_LINE_SKIPS[`${spec.conceptId}:${spec.coverage}:${spec.mirror ? 'm' : '-'}`]
  return !skips?.includes(end - 10)
}

/**
 * Runs the play from this spot on a plain look (no press, disguise or extra blitz) and says
 * whether a throw to the right read completes in time. This is what END_LINE_SKIPS is built from.
 */
export function readCompletes(spec: SnapSpec): boolean {
  const plain: SnapSpec = {
    ...spec,
    press: false,
    disguise: false,
    blitz: false,
    blitzStrong: true,
    tell: true,
  }
  const snap = lineSnap(plain)
  const rule = readFor(plain.conceptId, plain.coverage, snap.freeRushers > 0, plain.mirror)
  const before = snap.freeRushers > 0 ? snap.pressureT - 0.3 : 2.8
  const slots = new Set<Slot>(rule.throw)
  for (const target of snap.eligible) {
    if (!slots.has((snap.offense[target] as (typeof snap.offense)[number]).slot)) continue
    for (const t of READ_TIMES) {
      if (t >= before) break
      for (const type of ['bullet', 'touch'] as const) {
        if (resolveThrow(snap, target, type, t).result === 'complete') return true
      }
    }
  }
  return false
}

/** Yards to go to the goal line, with midfield for snaps that never had one. */
export function toGoalOf(spec: SnapSpec): number {
  return spec.toGoal ?? 50
}

/** Goal to go: the line to gain is the goal line. */
export function goalToGo(spec: SnapSpec): boolean {
  return spec.toGoal != null && spec.distance >= spec.toGoal
}

/** The distance half of down and distance: "7", or "Goal" when the goal line is the line to gain. */
export function distanceText(spec: SnapSpec): string {
  return goalToGo(spec) ? 'Goal' : String(spec.distance)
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
