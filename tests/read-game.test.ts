import { describe, expect, it } from 'vitest'
import { compilePlay } from '../src/play/compile'
import { buildConcept, CONCEPTS } from '../src/read/concepts'
import { COVERAGE_INFO, COVERAGES } from '../src/read/coverages'
import { dailySnaps, dayKey, dayNumber, SNAPS_PER_DAY, specFor } from '../src/read/daily'
import { snapPlayFile, throwPlayFile } from '../src/read/playFile'
import { shareText, streak } from '../src/read/results'
import { createRng, hashSeed } from '../src/read/rng'
import { judgeRead, rankReads, scoreSnap } from '../src/read/score'
import { simulateSnap, type SnapSim } from '../src/read/sim'
import { teamOffense } from '../src/read/teamPlay'
import { bestThrow, resolveThrow, sackResult } from '../src/read/throw'

function concept(id: string) {
  const found = CONCEPTS.find((item) => item.id === id)
  if (found == null) throw new Error(`no concept ${id}`)
  return found
}

function receiver(sim: SnapSim, id: string): number {
  const index = sim.ids.indexOf(id)
  if (index < 0) throw new Error(`no player ${id}`)
  return index
}

describe('read game: daily snaps', () => {
  it('numbers the days from the first one', () => {
    expect(dayNumber('2026-12-11')).toBe(1)
    expect(dayNumber('2026-12-12')).toBe(2)
    expect(dayNumber('2027-01-01')).toBe(22)
    expect(dayKey(new Date(2026, 11, 11, 23, 30))).toBe('2026-12-11')
  })

  it('gives everyone the same five snaps on a day, and different ones the next day', () => {
    const today = dailySnaps('2026-12-11')
    expect(today).toEqual(dailySnaps('2026-12-11'))
    expect(today).toHaveLength(SNAPS_PER_DAY)
    expect(dailySnaps('2026-12-12')).not.toEqual(today)
    // The first four are four different coverages.
    expect(new Set(today.slice(0, 4).map((snap) => snap.coverage)).size).toBe(4)
  })

  it('plays the same snap the same way every time', () => {
    const snap = dailySnaps('2026-12-11')[0]
    if (snap == null) throw new Error('no snap')
    const a = simulateSnap(specFor(snap))
    const b = simulateSnap(specFor(snap))
    expect(Array.from(a.xs)).toEqual(Array.from(b.xs))
    expect(a.coverage).toBe(snap.coverage)
  })
})

describe('read game: throws', () => {
  it('finds the flat open against Cover 3 on slant-flat', () => {
    const sim = simulateSnap({ offense: buildConcept(concept('slant-flat')), coverage: 'cover3' })
    const result = resolveThrow(sim, receiver(sim, 'rb'), 1.0)
    expect(result.outcome).toBe('complete')
    expect(result.window).toBeGreaterThan(0.2)
  })

  it('sacks the QB who holds it past the rush', () => {
    const sim = simulateSnap({ offense: buildConcept(concept('verts')), coverage: 'cover0' })
    expect(sim.pressureT).toBeLessThan(2.5)
    expect(sackResult(sim).outcome).toBe('sack')
  })

  it('always has a best throw that is not picked off', () => {
    for (const item of CONCEPTS) {
      for (const coverage of COVERAGES) {
        const sim = simulateSnap({ offense: buildConcept(item), coverage })
        const best = bestThrow(sim)
        expect(best.target).toBeGreaterThanOrEqual(0)
        expect(resolveThrow(sim, best.target, best.throwT).outcome).not.toBe('interception')
      }
    }
  })
})

describe('read game: grading', () => {
  const sim = simulateSnap({ offense: buildConcept(concept('smash')), coverage: 'cover3' })

  it('grades against the coach’s read when there is one', () => {
    const z = receiver(sim, 'z')
    const h = receiver(sim, 'h')
    const result = resolveThrow(sim, z, 1.2)
    expect(judgeRead(sim, result, { target: z, note: 'Hitch vs soft corner' })).toMatchObject({
      right: true,
      source: 'coach',
      note: 'Hitch vs soft corner',
    })
    expect(judgeRead(sim, result, { target: h }).right).toBe(false)
  })

  it('without a coach’s read, the top-ranked throw is the right one', () => {
    const top = rankReads(sim, 1.2)[0]
    if (top == null) throw new Error('no reads')
    expect(judgeRead(sim, resolveThrow(sim, top.target, 1.2)).right).toBe(
      top.result.outcome !== 'interception',
    )
  })

  it('scores a snap out of 100', () => {
    const result = resolveThrow(sim, receiver(sim, 'z'), 1.2)
    const best = scoreSnap({ ...result, outcome: 'complete', yards: 30 }, true, 'cover3', 'cover3')
    expect(best.total).toBe(100)
    const worst = scoreSnap(
      { ...result, outcome: 'interception', yards: 0 },
      false,
      'cover2',
      'cover3',
    )
    expect(worst.total).toBe(0)
  })
})

describe('read game: sharing', () => {
  const scores = [100, 80, 45, 0, 60].map((total) => ({
    completion: 0,
    yards: 0,
    read: total >= 60 ? 20 : 0,
    call: total >= 80 ? 20 : 0,
    total,
  }))

  it('shares a short score with no dashes', () => {
    const text = shareText('2026-12-11', scores)
    expect(text).toContain('Daily Read #1: 285/500')
    expect(text).toContain('🟩🟩🟧🟥🟨')
    expect(text).toContain('schemehq.app/daily')
    expect(text).not.toMatch(/[–—]/)
  })

  it('counts finished days in a row', () => {
    const done = new Set(['2026-12-09', '2026-12-10', '2026-12-11'])
    expect(streak('2026-12-11', (day) => done.has(day))).toBe(3)
    expect(streak('2026-12-12', (day) => done.has(day))).toBe(3)
    expect(streak('2026-12-13', (day) => done.has(day))).toBe(0)
  })

  it('keeps coverage teaching text free of dashes', () => {
    for (const coverage of COVERAGES) {
      const info = COVERAGE_INFO[coverage]
      expect(`${info.what} ${info.beat}`).not.toMatch(/[–—]/)
    }
  })
})

describe('read game: the 3D play', () => {
  it('builds plays the field can show, before and after the throw', () => {
    const rng = createRng(hashSeed('play-file'))
    for (const coverage of COVERAGES) {
      const sim = simulateSnap({ offense: buildConcept(concept('mesh')), coverage, flavor: rng() })
      const snap = compilePlay(snapPlayFile(sim, 'snap'))
      expect(snap.count).toBe(22)
      for (const target of sim.eligible) {
        const result = resolveThrow(sim, target, 1.3)
        const file = throwPlayFile(sim, result, 'snap')
        const segments = file.ball.segments
        expect(segments[segments.length - 1]?.t1).toBe(file.meta.duration)
        for (let i = 1; i < segments.length; i += 1) {
          expect(segments[i]?.t0).toBe(segments[i - 1]?.t1)
        }
        expect(() => compilePlay(file)).not.toThrow()
      }
    }
  })
})

describe('read game: a coach’s own play', () => {
  it('runs the play’s offense against a generated defense', () => {
    const base = snapPlayFile(
      simulateSnap({ offense: buildConcept(concept('dagger')), coverage: 'cover2' }),
      'coach-play',
    )
    // A coach's play brings its own defense; the game replaces it.
    const team = teamOffense(base)
    if (team == null) throw new Error('no offense')
    expect(team.offense.players).toHaveLength(11)
    expect(team.receivers).toHaveLength(5)
    const sim = simulateSnap({ offense: team.offense, coverage: 'cover1' })
    expect(sim.count).toBe(22)
    expect(sim.eligible).toHaveLength(5)
  })

  it('refuses a play with no QB', () => {
    const base = snapPlayFile(
      simulateSnap({ offense: buildConcept(concept('dagger')), coverage: 'cover2' }),
      'no-qb',
    )
    const file = { ...base, players: base.players.filter((player) => player.position !== 'QB') }
    expect(teamOffense(file)).toBeNull()
  })
})
