import { describe, expect, it } from 'vitest'
import {
  createRng,
  dailySnaps,
  hashSeed,
  POOL_V2_FROM,
  practiceSnap,
  REPEAT_DAYS,
  SNAPS_PER_DAY,
} from '../src/daily/daily'
import type { SnapSpec } from '../src/daily/engine'
import { COVERAGES } from '../src/daily/field'
import { CONCEPTS } from '../src/daily/plays'
import { readFor } from '../src/daily/rules'

const addDays = (key: string, days: number) =>
  new Date(Date.parse(`${key}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

const DAYS = 3 * 365
const days: SnapSpec[][] = Array.from({ length: DAYS }, (_, i) =>
  dailySnaps(addDays(POOL_V2_FROM, i)),
)
const pair = (s: Pick<SnapSpec, 'conceptId' | 'coverage'>) => `${s.conceptId}|${s.coverage}`

describe('Daily Read variety', () => {
  it('has a deep pool of plays, sets, coverages and situations', () => {
    expect(CONCEPTS.length).toBeGreaterThanOrEqual(13)
    expect(new Set(CONCEPTS.map((c) => c.formation)).size).toBeGreaterThanOrEqual(3)
    expect(COVERAGES.length).toBeGreaterThanOrEqual(8)
    const situations = new Set(days.flat().map((s) => `${s.down}&${s.distance}`))
    const spots = new Set(days.flat().map((s) => s.toGoal))
    expect(situations.size).toBeGreaterThanOrEqual(15)
    expect(spots.size).toBeGreaterThanOrEqual(20)
  })

  it('keeps the days people already played exactly as they were', () => {
    const brief = (key: string) =>
      dailySnaps(key).map((s) => [s.conceptId, s.coverage, s.down, s.distance, s.toGoal])
    expect(brief('2026-12-11')).toEqual([
      ['stick', 'cover3', 2, 7, 32],
      ['curl-flat', 'cover1', 3, 3, 26],
      ['drive', 'cover2man', 2, 12, 26],
      ['slant-flat', 'tampa2', 3, 3, 14],
      ['verts', 'cover0', 2, 4, 32],
    ])
    expect(brief('2026-12-12')).toEqual([
      ['slant-flat', 'cover1', 2, 4, 60],
      ['verts', 'cover2man', 3, 6, 68],
      ['stick', 'cover3', 3, 6, 11],
      ['drive', 'cover0', 2, 12, 32],
      ['curl-flat', 'cover0', 2, 7, 32],
    ])
  })

  it(`never brings a play back against the same coverage within ${REPEAT_DAYS} days`, () => {
    const last = new Map<string, number>()
    let closest = Infinity
    days.forEach((snaps, day) => {
      for (const s of snaps) {
        const seen = last.get(pair(s))
        if (seen != null) closest = Math.min(closest, day - seen)
        last.set(pair(s), day)
      }
    })
    expect(closest).toBeGreaterThan(REPEAT_DAYS)
  })

  it('runs five different plays a day, none of them from yesterday', () => {
    days.forEach((snaps, day) => {
      expect(snaps).toHaveLength(SNAPS_PER_DAY)
      expect(new Set(snaps.map((s) => s.conceptId)).size).toBe(SNAPS_PER_DAY)
      const yesterday = new Set((days[day - 1] ?? []).map((s) => s.conceptId))
      expect(snaps.filter((s) => yesterday.has(s.conceptId))).toEqual([])
      // Four different coverages, then one that repeats, so the last can't be counted out.
      expect(new Set(snaps.slice(0, 4).map((s) => s.coverage)).size).toBe(4)
    })
  })

  it('spreads the coverages and plays evenly, so the coverage odds stay true', () => {
    const all = days.flat()
    for (const coverage of COVERAGES) {
      const share = all.filter((s) => s.coverage === coverage).length / all.length
      expect(Math.abs(share - 1 / COVERAGES.length)).toBeLessThan(0.015)
    }
    for (const concept of CONCEPTS) {
      const share = all.filter((s) => s.conceptId === concept.id).length / all.length
      expect(Math.abs(share - 1 / CONCEPTS.length)).toBeLessThan(0.015)
    }
  })

  it('gives the same snaps for a day whatever order the days are asked for', () => {
    const late = addDays(POOL_V2_FROM, DAYS + 200)
    const first = JSON.stringify(dailySnaps(late))
    expect(JSON.stringify(dailySnaps(addDays(POOL_V2_FROM, 3)))).toBe(JSON.stringify(days[3]))
    expect(JSON.stringify(dailySnaps(late))).toBe(first)
  })

  it('keeps practice from repeating a play and look it just showed', () => {
    const rng = createRng(hashSeed('variety'))
    const played: SnapSpec[] = []
    for (let n = 0; n < 60; n += 1) {
      const spec = practiceSnap(rng, null, played.slice(-40))
      const recent = played.slice(-40)
      expect(recent.map(pair)).not.toContain(pair(spec))
      expect(spec.conceptId).not.toBe(played[played.length - 1]?.conceptId)
      played.push(spec)
    }
  })

  it('flips the Cover 6 read with the play, since quarters is always to the strength', () => {
    expect(readFor('smash', 'cover6', false, false).throw).toEqual(['Z', 'H'])
    expect(readFor('smash', 'cover6', false, true).throw).toEqual(['X', 'Y'])
    // A coverage that plays both sides alike reads the same either way.
    expect(readFor('smash', 'cover3', false, true).throw).toEqual(
      readFor('smash', 'cover3', false, false).throw,
    )
  })
})
