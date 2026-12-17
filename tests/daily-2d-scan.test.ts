import { describe, expect, it } from 'vitest'
import { createRng, practiceSnap } from '../src/daily/daily'
import { lineSnap } from '../src/daily/engine'
import { COVERAGES } from '../src/daily/field'
import { eyesFocus, eyesOn, scanPlan } from '../src/daily/scan'

const SNAPS = Array.from({ length: 60 }, (_, n) =>
  lineSnap(practiceSnap(createRng(500 + n), COVERAGES[n % COVERAGES.length] ?? null)),
)

describe('scan and tap: the eyes move through the reads', () => {
  it('looks at every eligible receiver once, in time order, back last', () => {
    for (const snap of SNAPS) {
      const plan = scanPlan(snap)
      expect(plan.map((r) => r.target).sort()).toEqual([...snap.eligible].sort())
      for (let k = 1; k < plan.length; k += 1) {
        expect(plan[k]!.from).toBeGreaterThan(plan[k - 1]!.from)
      }
      const rb = snap.offense.findIndex((r) => r.slot === 'RB')
      if (snap.eligible.includes(rb)) expect(plan.at(-1)!.target).toBe(rb)
    }
  })

  it('gets to the first read before the rush does', () => {
    for (const snap of SNAPS) {
      expect(scanPlan(snap)[0]!.from).toBeLessThan(snap.pressureT)
    }
  })

  it('has nobody to throw to during the first step of the drop', () => {
    for (const snap of SNAPS) {
      const plan = scanPlan(snap)
      expect(eyesOn(plan, 0.1)).toBeNull()
      expect(eyesFocus(snap, plan, 0.1)).toBeNull()
      expect(eyesOn(plan, plan[0]!.from)).toBe(plan[0]!.target)
    }
  })
})

describe('scan levels', () => {
  it('high school is slowest and NFL fastest', () => {
    for (let s = 1; s <= 40; s++) {
      const snap = lineSnap(practiceSnap(createRng(s)))
      const hs = scanPlan(snap, 'high-school')
      const col = scanPlan(snap, 'college')
      const nfl = scanPlan(snap, 'nfl')
      expect(hs.map((r) => r.target)).toEqual(col.map((r) => r.target))
      expect(nfl.map((r) => r.target)).toEqual(col.map((r) => r.target))
      hs.forEach((r, k) => {
        expect(r.from).toBeGreaterThanOrEqual((col[k] as typeof r).from)
        expect((col[k] as typeof r).from).toBeGreaterThanOrEqual((nfl[k] as typeof r).from)
      })
    }
  })
})
