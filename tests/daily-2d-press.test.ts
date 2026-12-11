import { describe, expect, it } from 'vitest'
import type { SnapSpec } from '../src/daily/engine'
import { defenderAt, lineSnap, offenseAt, resolveThrow } from '../src/daily/engine'
import { COVERAGES } from '../src/daily/field'
import { CONCEPTS } from '../src/daily/plays'
import { readFor } from '../src/daily/rules'

const base: SnapSpec = {
  conceptId: 'hitch-seam',
  mirror: false,
  coverage: 'cover1',
  disguise: false,
  blitz: false,
  blitzStrong: true,
  tell: true,
  press: true,
  down: 1,
  distance: 10,
  toGoal: 60,
  bounded: true,
}

const MAN = ['cover0', 'cover1', 'cover2man'] as const
const TIMES = Array.from({ length: 22 }, (_, i) => 0.6 + i * 0.1)

/** A throw to the play's right read completes before the rush gets there. */
function rightReadOpen(spec: SnapSpec): boolean {
  const snap = lineSnap(spec)
  const before = snap.freeRushers > 0 ? snap.pressureT - 0.3 : 2.8
  const rule = readFor(spec.conceptId, spec.coverage, snap.freeRushers > 0, spec.mirror)
  return snap.eligible.some(
    (target) =>
      rule.throw.includes((snap.offense[target] as (typeof snap.offense)[number]).slot) &&
      TIMES.some(
        (t) =>
          t < before &&
          (['bullet', 'touch'] as const).some(
            (type) => resolveThrow(snap, target, type, t).result === 'complete',
          ),
      ),
  )
}

/** The X receiver and the corner pressing him. */
function hitch(spec: SnapSpec) {
  const snap = lineSnap(spec)
  const x = snap.offense.findIndex((r) => r.slot === 'X')
  const corner = snap.defense.findIndex((d) => d.role.kind === 'man' && d.role.target === x)
  return { snap, x, corner }
}

describe('Daily Read against press man', () => {
  it('leaves the right read open for every play against every man coverage', () => {
    for (const c of CONCEPTS) {
      for (const coverage of MAN) {
        for (const mirror of [false, true]) {
          for (const blitz of [false, true]) {
            expect(rightReadOpen({ ...base, conceptId: c.id, coverage, mirror, blitz })).toBe(true)
          }
        }
      }
    }
  }, 60_000)

  it('runs the pressed corner past a hitch, so the ball on time beats him and a late one does not', () => {
    const { snap, x, corner } = hitch(base)
    // He runs with the stem and is still going upfield after the receiver stops.
    const settled = offenseAt(snap, x, 1.3)
    expect(defenderAt(snap, corner, 1.3).d).toBeGreaterThan(settled.d + 1)
    // Then he plants and drives back on it.
    expect(defenderAt(snap, corner, 2.4).d).toBeLessThan(settled.d + 0.5)
    expect(resolveThrow(snap, x, 'bullet', 0.6).result).toBe('complete')
    expect(resolveThrow(snap, x, 'bullet', 1.4).result).toBe('breakup')
  })

  it('keeps the pressed corner on top of routes that do not come back to the ball', () => {
    // A go route never stops, so the corner never overruns it.
    const { snap, x, corner } = hitch({ ...base, conceptId: 'verts' })
    for (let t = 0.5; t <= 2.5; t += 0.5) {
      expect(defenderAt(snap, corner, t).d).toBeGreaterThan(offenseAt(snap, x, t).d - 1.5)
      expect(defenderAt(snap, corner, t).d).toBeLessThan(offenseAt(snap, x, t).d + 1)
    }
  })

  it('leaves the days people already played with the press they played against', () => {
    const { snap, x } = hitch({ ...base, bounded: false })
    expect(resolveThrow(snap, x, 'bullet', 0.6).result).toBe('breakup')
  })

  it('runs every route and every defender on an open field the same as before the end line', () => {
    for (const c of CONCEPTS) {
      for (const coverage of COVERAGES) {
        for (const mirror of [false, true]) {
          const spec: SnapSpec = { ...base, conceptId: c.id, coverage, mirror, press: false }
          const bounded = lineSnap(spec)
          const open = lineSnap({ ...spec, bounded: false })
          for (let t = 0; t <= 5; t += 0.25) {
            bounded.offense.forEach((_, i) =>
              expect(offenseAt(bounded, i, t)).toEqual(offenseAt(open, i, t)),
            )
            bounded.defense.forEach((_, k) =>
              expect(defenderAt(bounded, k, t)).toEqual(defenderAt(open, k, t)),
            )
          }
        }
      }
    }
  }, 60_000)
})
