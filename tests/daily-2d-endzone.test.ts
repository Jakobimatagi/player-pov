import { describe, expect, it } from 'vitest'
import {
  createRng,
  dailySnaps,
  distanceText,
  goalToGo,
  guidedSnap,
  hashSeed,
  POOL_V2_FROM,
  practiceSnap,
  END_LINE_REACH,
  END_LINE_SKIPS,
  readCompletes,
  readHolds,
  TO_GOAL,
  toGoalOf,
} from '../src/daily/daily'
import {
  defenderAt,
  endLineOf,
  lineSnap,
  offenseAt,
  resolveThrow,
  SNAP_SECONDS,
  type SnapSpec,
} from '../src/daily/engine'
import { COVERAGES } from '../src/daily/field'
import { gradeSnap } from '../src/daily/grade'
import { END_LINE_ROOM, CONCEPTS } from '../src/daily/plays'
import { frameAt, playEnd } from '../src/daily/replay'

const base: SnapSpec = {
  conceptId: 'verts',
  mirror: false,
  coverage: 'cover3',
  disguise: false,
  blitz: false,
  blitzStrong: true,
  tell: true,
  press: false,
  down: 1,
  distance: 10,
}

const addDays = (key: string, n: number) =>
  new Date(Date.parse(`${key}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** Every play against every look from a few spots near the goal line. */
function nearGoal(): SnapSpec[] {
  const out: SnapSpec[] = []
  for (const toGoal of [3, 9, 14, 21]) {
    for (const c of CONCEPTS) {
      for (const coverage of COVERAGES) {
        for (const mirror of [false, true]) {
          out.push({ ...base, conceptId: c.id, coverage, mirror, toGoal, bounded: true })
        }
      }
    }
  }
  return out
}

describe('Daily Read near the goal line', () => {
  it('ends the field at the back of the end zone from the new pool on, and leaves old days open', () => {
    for (const spec of dailySnaps(addDays(POOL_V2_FROM, -1))) {
      expect(spec.bounded).toBeUndefined()
      expect(endLineOf(spec)).toBeNull()
    }
    for (const spec of dailySnaps(POOL_V2_FROM)) {
      expect(spec.bounded).toBe(true)
      expect(endLineOf(spec)).toBe(toGoalOf(spec) + 10)
    }
    expect(practiceSnap(createRng(5)).bounded).toBe(true)
    expect(guidedSnap(createRng(hashSeed('daily-read-2d:guided:4')), 'cover0').bounded).toBe(true)
  })

  it('keeps every receiver and defender inside the end line for the whole play', () => {
    for (const spec of nearGoal()) {
      const snap = lineSnap(spec)
      const end = endLineOf(spec) as number
      for (let t = 0; t <= SNAP_SECONDS; t += 0.25) {
        for (const i of snap.eligible) {
          expect(offenseAt(snap, i, t).d).toBeLessThanOrEqual(end - END_LINE_ROOM + 1e-9)
        }
        snap.defense.forEach((_, k) => {
          expect(defenderAt(snap, k, t).d).toBeLessThanOrEqual(end + 1e-6)
        })
      }
      for (const runner of snap.offense) {
        for (const p of runner.points) expect(p.d).toBeLessThanOrEqual(end - END_LINE_ROOM + 1e-9)
      }
    }
  }, 30_000)

  it('turns a go route at the 9 into a back line fade toward its own sideline', () => {
    const snap = lineSnap({ ...base, toGoal: 9, bounded: true })
    const end = endLineOf(snap.spec) as number
    const x = snap.offense.findIndex((r) => r.slot === 'X')
    const start = snap.offense[x]!.start
    const late = offenseAt(snap, x, 4)
    expect(late.d).toBeCloseTo(end - END_LINE_ROOM, 6)
    // X lines up on the left, so the fade drifts left, toward the sideline.
    expect(late.x).toBeLessThan(start.x - 1)
  })

  it('catches every ball inside the end line, and a catch past the goal line is a touchdown', () => {
    let tds = 0
    for (const spec of nearGoal().filter((_, i) => i % 3 === 0)) {
      const snap = lineSnap(spec)
      const end = endLineOf(spec) as number
      const toGoal = toGoalOf(spec)
      for (const target of snap.eligible) {
        for (const t of [0.8, 1.4, 2.0, 2.6]) {
          for (const type of ['bullet', 'touch'] as const) {
            const out = resolveThrow(snap, target, type, t)
            if (out.result !== 'complete') continue
            expect(out.flight!.to.d).toBeLessThan(end)
            const grade = gradeSnap(snap, {
              play: { kind: 'throw', target, type, at: t, checkdown: false },
            })
            expect(grade.yards).toBeLessThanOrEqual(toGoal)
            if (out.flight!.to.d >= toGoal) {
              tds += 1
              expect(grade.td).toBe(true)
              expect(grade.first).toBe(true)
            }
          }
        }
      }
    }
    expect(tds).toBeGreaterThan(0)
  }, 60_000)

  it('stops the runner where he caught it in the end zone, and runs one caught short into it', () => {
    let inEndZone = 0
    let ranIn = 0
    for (const spec of nearGoal().filter((_, i) => i % 4 === 0)) {
      const snap = lineSnap(spec)
      const end = endLineOf(spec) as number
      const toGoal = toGoalOf(spec)
      for (const target of snap.eligible) {
        for (const t of [0.8, 1.6, 2.4]) {
          const out = resolveThrow(snap, target, 'touch', t)
          if (out.result !== 'complete') continue
          const grade = gradeSnap(snap, {
            play: { kind: 'throw', target, type: 'touch', at: t, checkdown: false },
          })
          if (!grade.td) continue
          const spot = frameAt(snap, grade, playEnd(snap, grade)).ball!.at
          expect(spot.d).toBeGreaterThan(toGoal)
          expect(spot.d).toBeLessThan(end)
          if (out.flight!.to.d >= toGoal) {
            inEndZone += 1
            expect(spot.d).toBeCloseTo(out.flight!.to.d, 6)
          } else {
            ranIn += 1
          }
        }
      }
    }
    expect(inEndZone).toBeGreaterThan(0)
    expect(ranIn).toBeGreaterThan(0)
  }, 60_000)

  it('only puts a play on a spot where its right read still completes', () => {
    for (let i = 0; i < 120; i += 1) {
      for (const spec of dailySnaps(addDays(POOL_V2_FROM, i))) expect(readHolds(spec)).toBe(true)
    }
    // Inside the 20, the Cover 2 safety sits on the end line over the smash corner route.
    const squeezed: SnapSpec = { ...base, conceptId: 'smash', coverage: 'cover2', toGoal: 14 }
    expect(readHolds({ ...squeezed, bounded: true })).toBe(false)
    expect(readHolds(squeezed)).toBe(true)
  })

  it('skips exactly the spots where the end line takes the right read away', () => {
    const found: Record<string, number[]> = {}
    for (const c of CONCEPTS) {
      for (const coverage of COVERAGES) {
        for (const mirror of [false, true]) {
          for (const toGoal of TO_GOAL.filter((yards) => yards <= END_LINE_REACH)) {
            const spec: SnapSpec = {
              ...base,
              conceptId: c.id,
              coverage,
              mirror,
              distance: Math.min(10, toGoal),
              toGoal,
            }
            // On an open field the read always completes, so a miss is the end line's doing.
            expect(readCompletes(spec)).toBe(true)
            if (readCompletes({ ...spec, bounded: true })) continue
            const key = `${c.id}:${coverage}:${mirror ? 'm' : '-'}`
            found[key] = [...(found[key] ?? []), toGoal]
          }
        }
      }
    }
    expect(found).toEqual(END_LINE_SKIPS)
  }, 120_000)

  it('calls it goal to go inside the 10 and scores it that way', () => {
    let seen = 0
    for (let i = 0; i < 60; i += 1) {
      for (const spec of dailySnaps(addDays(POOL_V2_FROM, i))) {
        if (!goalToGo(spec)) {
          expect(distanceText(spec)).toBe(String(spec.distance))
          continue
        }
        seen += 1
        expect(toGoalOf(spec)).toBeLessThanOrEqual(10)
        expect(spec.distance).toBe(toGoalOf(spec))
        expect(distanceText(spec)).toBe('Goal')
      }
    }
    expect(seen).toBeGreaterThan(0)
    expect(distanceText({ ...base, toGoal: 30 })).toBe('10')
  })
})
