import { describe, expect, it } from 'vitest'
import { createRng, practiceSnap, toGoalOf } from '../src/daily/daily'
import { defenderAt, lineSnap, qbAt, reactAt, resolveThrow, type Snap } from '../src/daily/engine'
import { COVERAGES, dist, FIELD_W } from '../src/daily/field'
import { type Grade, gradeSnap, sampleTimes, throwTo } from '../src/daily/grade'
import { frameAt, playEnd, resultSpot } from '../src/daily/replay'

/** A spread of snaps and every throw on them, with the grade each one gets. */
function plays(count: number): { snap: Snap; grade: Grade }[] {
  const rng = createRng(2026)
  const out: { snap: Snap; grade: Grade }[] = []
  for (let n = 0; n < count; n += 1) {
    const spec = practiceSnap(rng, COVERAGES[n % COVERAGES.length] ?? null)
    const snap = lineSnap(spec)
    for (const target of snap.eligible) {
      for (const at of sampleTimes(snap).filter((_, i) => i % 6 === 0)) {
        out.push({ snap, grade: gradeSnap(snap, { play: throwTo(snap, target, at) }) })
      }
    }
    out.push({ snap, grade: gradeSnap(snap, { play: { kind: 'sack' } }) })
    out.push({ snap, grade: gradeSnap(snap, { play: { kind: 'away', at: 1 } }) })
  }
  return out
}

const ALL = plays(70)
const of = (result: string) => ALL.filter((p) => p.grade.outcome.result === result)
const last = (p: { snap: Snap; grade: Grade }) => frameAt(p.snap, p.grade, playEnd(p.snap, p.grade))

describe('the play-out animation matches the result', () => {
  it('covers every result', () => {
    for (const result of ['complete', 'breakup', 'tipped', 'pick', 'sack', 'away']) {
      expect(of(result).length).toBeGreaterThan(0)
    }
  })

  it('keeps the ball in the quarterback hand until he lets it go', () => {
    for (const { snap, grade } of ALL) {
      const release = grade.outcome.flight?.t0 ?? grade.at ?? snap.pressureT
      const frame = frameAt(snap, grade, release * 0.9)
      expect(frame.ball).not.toBeNull()
      expect(dist(frame.ball!.at, qbAt(release * 0.9))).toBeLessThan(1)
    }
  })

  it('runs a catch to the spot the yards say, so the 1st down shows on the field', () => {
    for (const p of of('complete')) {
      const frame = last(p)
      const flight = p.grade.outcome.flight!
      const spot = frame.ball!.at
      expect(frame.offense(flight.target)).toEqual(spot)
      expect(frame.ball!.h).toBe(2)
      if (p.grade.td) {
        expect(spot.d).toBeGreaterThan(toGoalOf(p.snap.spec))
      } else {
        expect(spot.d).toBeCloseTo(p.grade.yards, 6)
        expect(spot.d >= p.snap.spec.distance).toBe(p.grade.first)
      }
      expect(resultSpot(p.snap, p.grade)).toEqual(spot)
    }
  })

  it('ends a pick in the defender hands, wherever he caught it', () => {
    for (const p of of('pick')) {
      const out = p.grade.outcome
      const flight = out.flight!
      const tc = flight.t0 + flight.T * (out.cut ?? 1)
      const caught = frameAt(p.snap, p.grade, tc + 1e-6)
      expect(dist(caught.ball!.at, caught.defense(out.by!))).toBeLessThan(1e-9)
      // He reached the ball where the engine says he did.
      expect(dist(caught.ball!.at, reactAt(p.snap, out.by!, flight, tc))).toBeLessThan(0.9)
      const frame = last(p)
      expect(dist(frame.ball!.at, frame.defense(out.by!))).toBeLessThan(1e-9)
    }
  })

  it('stops a low bullet where it was picked or tipped, not at the receiver', () => {
    const early = [...of('pick'), ...of('tipped')].filter((p) => (p.grade.outcome.cut ?? 1) < 1)
    expect(early.length).toBeGreaterThan(0)
    for (const p of early) {
      const out = p.grade.outcome
      const flight = out.flight!
      const tc = flight.t0 + flight.T * out.cut!
      const ball = frameAt(p.snap, p.grade, tc + 0.02).ball!
      expect(dist(ball.at, flight.to)).toBeGreaterThan(2)
    }
  })

  it('drops a ball that is broken up or tipped to the turf, out of everyone hands', () => {
    for (const p of [...of('breakup'), ...of('tipped')]) {
      const frame = last(p)
      expect(frame.ball!.h).toBe(0)
      expect(p.grade.yards).toBe(0)
    }
  })

  it('sends a throwaway out of bounds', () => {
    for (const p of of('away')) {
      const end = playEnd(p.snap, p.grade)
      const before = frameAt(p.snap, p.grade, end - 0.62).ball
      expect(before).not.toBeNull()
      const frame = last(p)
      expect(frame.ball).toBeNull()
      // On its way it crosses a sideline, with nobody catching it.
      let crossed = false
      for (let t = p.grade.at!; t < end; t += 0.02) {
        const ball = frameAt(p.snap, p.grade, t).ball
        if (ball != null && (ball.at.x < 0 || ball.at.x > FIELD_W)) crossed = true
      }
      expect(crossed).toBe(true)
    }
  })

  it('puts the quarterback down with the ball on a sack, the rusher on him', () => {
    for (const p of of('sack')) {
      const t = p.snap.pressureT
      expect(frameAt(p.snap, p.grade, t - 0.05).qbDown).toBe(false)
      const frame = frameAt(p.snap, p.grade, t)
      expect(frame.qbDown).toBe(true)
      expect(dist(frame.ball!.at, qbAt(t))).toBeLessThan(1)
      expect(dist(defenderAt(p.snap, p.snap.sacker, t), qbAt(t))).toBeLessThan(1.5)
      expect(last(p).qbDown).toBe(true)
    }
  })

  it('records where a tip or a bullet pick happened, and nothing else is cut short', () => {
    for (const p of ALL) {
      const out = p.grade.outcome
      if (out.cut == null) continue
      expect(out.result === 'pick' || out.result === 'tipped').toBe(true)
      expect(out.flight!.type).toBe('bullet')
      expect(out.cut).toBeGreaterThan(0)
      expect(out.cut).toBeLessThan(1)
    }
    const snap = ALL[0]!.snap
    const again = resolveThrow(snap, snap.eligible[0]!, 'touch', 1)
    expect(again.cut).toBeUndefined()
  })
})
