import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dailySnaps, practiceSnap, createRng, SNAPS_PER_DAY } from '../src/daily/daily'
import {
  awayOutcome,
  buildSnap,
  resolveThrow,
  sackOutcome,
  type SnapSpec,
} from '../src/daily/engine'
import { COVERAGE_LESSON, COVERAGES, PROTECTION_NAME } from '../src/daily/field'
import { CONCEPTS, ROUTES } from '../src/daily/plays'
import { headline, options, scoreSnap, shareText, SNAP_MAX, streak } from '../src/daily/score'

const base: SnapSpec = {
  conceptId: 'smash',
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

const DASHES = /[–—]/

describe('2D Daily Read', () => {
  it('gives everyone the same five snaps for a day', () => {
    const a = dailySnaps('2026-12-11')
    expect(a).toHaveLength(SNAPS_PER_DAY)
    expect(dailySnaps('2026-12-11')).toEqual(a)
    expect(dailySnaps('2026-12-12')).not.toEqual(a)
    expect(new Set(a.slice(0, 4).map((s) => s.coverage)).size).toBe(4)
  })

  it('lets the protection decide who comes free', () => {
    const blitz = { ...base, blitz: true, blitzStrong: true }
    // Doubles: the strength is the offense's right, so a strong-side blitz comes from the right.
    expect(buildSnap(blitz, 'right').freeRushers).toBe(0)
    expect(buildSnap(blitz, 'max').freeRushers).toBe(0)
    expect(buildSnap(blitz, 'left').freeRushers).toBe(1)
    const four = buildSnap(base, 'left')
    expect(four.freeRushers).toBe(0)
    expect(buildSnap(blitz, 'left').pressureT).toBeLessThan(four.pressureT)
  })

  it('takes the back out of the pattern when it stays in to block', () => {
    const out = buildSnap(base, 'left')
    const kept = buildSnap(base, 'max')
    expect(out.eligible).toHaveLength(5)
    expect(kept.eligible).toHaveLength(4)
    expect(kept.backIn).toBe(true)
  })

  it('always leaves a completion somewhere against a clean pocket', () => {
    for (const concept of CONCEPTS) {
      for (const coverage of COVERAGES) {
        const snap = buildSnap({ ...base, conceptId: concept.id, coverage, blitz: false }, 'max')
        const found = [0.8, 1.3, 1.8, 2.3].some((t) =>
          options(snap, t).some((o) => o.outcome.result === 'complete'),
        )
        expect(found, `${concept.id} against ${coverage}`).toBe(true)
      }
    }
  })

  it('punishes some throws with a pick, and plays out the same every time', () => {
    let picks = 0
    for (const coverage of COVERAGES) {
      const snap = buildSnap({ ...base, coverage }, 'max')
      for (const o of options(snap, 1.3)) if (o.outcome.result === 'pick') picks += 1
      const first = snap.eligible[0] as number
      expect(resolveThrow(snap, first, 'bullet', 1.1)).toEqual(
        resolveThrow(snap, first, 'bullet', 1.1),
      )
    }
    expect(picks).toBeGreaterThan(0)
  })

  it('scores out of 100 and gives nothing for a sack', () => {
    const snap = buildSnap(base, 'max')
    // Smash against Cover 3: the hitch is the read.
    const x = snap.offense.findIndex((r) => r.slot === 'X')
    const hitch = resolveThrow(snap, x, 'bullet', 1.0)
    const top = scoreSnap(snap, hitch, 'cover3', { target: x, type: 'bullet' })
    expect(top.read).toBe(true)
    expect(top.callPoints).toBe(10)
    expect(top.total).toBeLessThanOrEqual(SNAP_MAX)
    const sacked = scoreSnap(snap, sackOutcome(), null, null)
    expect(sacked.play).toBe(0)
    expect(sacked.read).toBe(false)
    expect(sacked.yards).toBeLessThan(0)
    expect(scoreSnap(snap, awayOutcome(), null, null).play).toBe(10)
  })

  it('builds share text and copy without dashes', () => {
    const snap = buildSnap(base, 'max')
    const result = scoreSnap(snap, sackOutcome(), null, null)
    const text = shareText('2026-12-11', [result, result])
    expect(text.split('\n')[0]).toBe('Daily Read #1: 0/500')
    expect(text).toContain('https://www.schemehq.app/daily')
    const copy = [
      text,
      headline(result),
      ...Object.values(COVERAGE_LESSON),
      ...Object.values(PROTECTION_NAME),
      ...Object.values(ROUTES).map((r) => r.say),
    ]
    for (const line of copy) expect(line).not.toMatch(DASHES)
  })

  it('counts a streak of finished days', () => {
    const done = new Set(['2026-12-10', '2026-12-11'])
    expect(streak('2026-12-11', (d) => done.has(d))).toBe(2)
    expect(streak('2026-12-12', (d) => done.has(d))).toBe(2)
    expect(streak('2026-12-13', (d) => done.has(d))).toBe(0)
  })

  it('makes practice snaps', () => {
    const rng = createRng(7)
    for (let i = 0; i < 20; i += 1) {
      const spec = practiceSnap(rng)
      expect(buildSnap(spec, 'left').eligible.length).toBeGreaterThan(3)
    }
  })

  it('stands alone: no three.js and nothing from the 3D game or the play engine', () => {
    const dir = join(__dirname, '../src/daily')
    for (const file of readdirSync(dir)) {
      const text = readFileSync(join(dir, file), 'utf8')
      expect(text, file).not.toMatch(/from '(three|@react-three\/[^']+)'/)
      expect(text, file).not.toMatch(/from '\.\.\/(read|play|viewer|engine)\//)
    }
  })
})
