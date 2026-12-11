import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  dailySnaps,
  practiceSnap,
  createRng,
  goalToGo,
  spotText,
  toGoalOf,
  withFieldPosition,
} from '../src/daily/daily'
import { buildSnap, lineSnap, resolveThrow, type SnapSpec } from '../src/daily/engine'
import { COVERAGES } from '../src/daily/field'
import { CONCEPTS } from '../src/daily/plays'
import {
  BUCKETS,
  CHECKDOWN_CAP,
  dayLine,
  dotTone,
  type Grade,
  gradeSnap,
  medalFor,
  oneLiner,
  passerRating,
  PERFECT,
  PERFECT_RATING,
  perfectThrow,
  PICK_POINTS,
  rankFor,
  type SnapChoice,
  snapFor,
  throwTable,
  throwTo,
  VERDICT_SAY,
} from '../src/daily/grade'
import { LOCKER, shareTextV2, streakFrom, summarize } from '../src/daily/record'
import {
  averagePoints,
  type DayStats,
  histBucket,
  MIN_PLAYERS,
  mostThrown,
  snapStats,
  topPercent,
} from '../src/daily/results'
import { coverageOdds, lookOf, teachSteps } from '../src/daily/teach'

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
  toGoal: 45,
}

const DASHES = /[–—]/

/** Every concept against every coverage. Max protection keeps the pocket clean; the back stays in. */
function everySnap(protection: 'max' | 'left' = 'max') {
  return CONCEPTS.flatMap((concept) =>
    COVERAGES.map((coverage) =>
      buildSnap({ ...base, conceptId: concept.id, coverage }, protection),
    ),
  )
}

function bucketSum(g: Grade) {
  return BUCKETS.reduce((sum, b) => sum + g.buckets[b.id].points, 0)
}

describe('Daily Read grade', () => {
  it('splits 200 points into three buckets', () => {
    expect(BUCKETS.map((b) => [b.id, b.max])).toEqual([
      ['read', 100],
      ['timing', 60],
      ['first', 40],
    ])
    expect(BUCKETS.reduce((sum, b) => sum + b.max, 0)).toBe(PERFECT)
  })

  it('gives the perfect throw full marks for read and timing', () => {
    let checked = 0
    for (const snap of everySnap()) {
      const best = perfectThrow(snap)
      if (best == null) continue
      const choice: SnapChoice = {
        play: {
          kind: 'throw',
          target: best.target,
          type: best.type,
          at: best.at,
          checkdown: false,
        },
      }
      const g = gradeSnap(snap, choice)
      if (g.outcome.result === 'pick' || g.checkdown) continue
      expect(g.buckets.read.points, snap.spec.conceptId).toBe(100)
      expect(g.buckets.timing.points).toBe(60)
      expect(g.total).toBe(bucketSum(g))
      if (g.first) {
        expect(g.total).toBe(PERFECT)
        expect(g.verdict).toBe('perfect')
      }
      checked += 1
    }
    expect(checked).toBeGreaterThan(20)
  })

  it('grades the same choices the same way every time', () => {
    const snap = buildSnap(base, 'left')
    const choice: SnapChoice = {
      play: {
        kind: 'throw',
        target: snap.eligible[0] as number,
        type: 'touch',
        at: 1.2,
        checkdown: false,
      },
    }
    expect(gradeSnap(snap, choice)).toEqual(gradeSnap(snap, choice))
  })

  it('makes a pick worth -40 and nothing else', () => {
    let found = 0
    for (const snap of everySnap()) {
      for (const target of snap.eligible) {
        for (const at of [0.6, 1.2, 1.8]) {
          for (const type of ['bullet', 'touch'] as const) {
            if (resolveThrow(snap, target, type, at).result !== 'pick') continue
            const g = gradeSnap(snap, {
              play: { kind: 'throw', target, type, at, checkdown: false },
            })
            expect(g.total).toBe(PICK_POINTS)
            expect(g.verdict).toBe('pick')
            expect(dotTone(g)).toBe('pick')
            found += 1
          }
        }
      }
    }
    expect(found).toBeGreaterThan(0)
  })

  it(`caps a checkdown at ${CHECKDOWN_CAP}`, () => {
    let found = 0
    for (const snap of everySnap('left')) {
      const rb = snap.offense.findIndex((r) => r.slot === 'RB')
      if (rb < 0 || !snap.eligible.includes(rb)) continue
      for (const at of [0.8, 1.4, 2]) {
        const g = gradeSnap(snap, {
          play: { kind: 'throw', target: rb, type: 'bullet', at, checkdown: true },
        })
        expect(g.total).toBeLessThanOrEqual(CHECKDOWN_CAP)
        found += 1
      }
    }
    expect(found).toBeGreaterThan(0)
  })

  it('makes each snap one decision: the tap throws the ball he needs', () => {
    for (const snap of everySnap('left').slice(0, 20)) {
      const rb = snap.offense.findIndex((r) => r.slot === 'RB')
      for (const target of snap.eligible) {
        for (const at of [0.8, 1.6]) {
          const play = throwTo(snap, target, at)
          expect(play.kind).toBe('throw')
          if (play.kind !== 'throw') continue
          expect(play.checkdown).toBe(target === rb)
          const other = play.type === 'bullet' ? 'touch' : 'bullet'
          const mine = gradeSnap(snap, { play })
          const theirs = gradeSnap(snap, { play: { ...play, type: other } })
          // The ball he picks never grades worse than the other one.
          if (theirs.outcome.result !== 'pick') {
            expect(mine.outcome.result === 'pick').toBe(false)
          }
        }
      }
    }
  })

  it('scores a sack at nothing', () => {
    const snap = buildSnap(base, 'left')
    const g = gradeSnap(snap, {
      play: { kind: 'sack' },
    })
    expect(g.total).toBe(0)
    expect(g.buckets.read.points).toBe(0)
    expect(g.verdict).toBe('sack')
  })

  it('lists every receiver you could have thrown to', () => {
    const snap = buildSnap(base, 'left')
    const best = perfectThrow(snap)
    const g = gradeSnap(snap, {
      play: { kind: 'away', at: 1 },
    })
    const rows = throwTable(snap, g)
    expect(rows).toHaveLength(snap.eligible.length)
    for (const row of rows) {
      for (const pct of [row.firstPct, row.bigPct, row.pickPct]) {
        expect(pct).toBeGreaterThanOrEqual(0)
        expect(pct).toBeLessThanOrEqual(100)
      }
    }
    expect(rows.filter((r) => r.isBest)).toHaveLength(best == null ? 0 : 1)
  })

  it('walks the teach tape in four steps without dashes', () => {
    const snap = buildSnap(base, 'left')
    const g = gradeSnap(snap, {
      play: { kind: 'sack' },
    })
    const steps = teachSteps(snap, g, 'Look', coverageOdds(lookOf(base)))
    expect(steps.map((s) => s.title)).toEqual([
      'Before the snap',
      'The coverage',
      'The key',
      'The throw',
    ])
    for (const s of steps) expect(s.body).not.toMatch(DASHES)
  })
})

describe('Daily Read pre-snap odds', () => {
  it('adds up to 100 and always gives the real coverage some odds', () => {
    for (const key of ['2026-12-11', '2026-12-12', '2026-12-25', '2027-01-01', '2027-03-15']) {
      for (const spec of dailySnaps(key)) {
        const odds = coverageOdds(lookOf(spec))
        expect(odds.reduce((sum, o) => sum + o.pct, 0)).toBe(100)
        const real = odds.find((o) => o.coverage === spec.coverage)
        expect(real, `${key} ${spec.coverage}`).toBeDefined()
        for (let i = 1; i < odds.length; i += 1) {
          expect((odds[i - 1]?.pct ?? 0) >= (odds[i]?.pct ?? 0)).toBe(true)
        }
      }
    }
  })

  it('gives odds only to coverages that can show the look', () => {
    // Nobody deep: only Cover 0 plays with nobody deep, and it never rotates into it.
    expect(coverageOdds({ shell: 'zero', tight: false, walk: false })).toEqual([
      { coverage: 'cover0', pct: 100 },
    ])
    // Tight corners only come from man coverage.
    const tight = coverageOdds({ shell: 'one-high', tight: true, walk: false })
    for (const o of tight) expect(['cover0', 'cover1', 'cover2man']).toContain(o.coverage)
    // Tampa 2 and 2 Man never blitz, so a backer walking up rules them out.
    const walk = coverageOdds({ shell: 'two-high', tight: false, walk: true })
    for (const o of walk) expect(['tampa2', 'cover2man']).not.toContain(o.coverage)
  })

  it('matches how often each coverage really turns up behind a look', () => {
    const rng = createRng(11)
    const seen = new Map<string, Map<string, number>>()
    const looks = new Map<string, ReturnType<typeof lookOf>>()
    for (let i = 0; i < 40000; i += 1) {
      const spec = practiceSnap(rng)
      const look = lookOf(spec)
      const key = JSON.stringify(look)
      looks.set(key, look)
      const row = seen.get(key) ?? new Map<string, number>()
      row.set(spec.coverage, (row.get(spec.coverage) ?? 0) + 1)
      seen.set(key, row)
    }
    let checked = 0
    for (const [key, row] of seen) {
      const total = [...row.values()].reduce((a, b) => a + b, 0)
      if (total < 2000) continue
      const look = looks.get(key)
      if (look == null) continue
      for (const o of coverageOdds(look)) {
        const real = ((row.get(o.coverage) ?? 0) / total) * 100
        expect(Math.abs(real - o.pct), `${key} ${o.coverage}`).toBeLessThan(4)
      }
      for (const coverage of row.keys()) {
        expect(coverageOdds(look).some((o) => o.coverage === coverage)).toBe(true)
      }
      checked += 1
    }
    expect(checked).toBeGreaterThan(3)
  })
})

describe('Daily Read protection', () => {
  const blitz: SnapSpec = { ...base, blitz: true, blitzStrong: true }

  it('slides the line to a blitzer who walks up', () => {
    expect(lineSnap({ ...blitz, tell: true }).freeRushers).toBe(0)
  })

  it('lets a blitz that never shows come free, so the hot throw is the read', () => {
    expect(lineSnap({ ...blitz, tell: false }).freeRushers).toBe(1)
  })

  it('keeps the back in the pattern for the checkdown', () => {
    const snap = lineSnap(base)
    expect(snap.backIn).toBe(false)
    expect(snap.eligible).toHaveLength(5)
  })

  it('rebuilds a snap saved with a protection the way it was played', () => {
    expect(snapFor(blitz, { protection: 'max' }).backIn).toBe(true)
    expect(snapFor(blitz, {}).backIn).toBe(false)
  })
})

describe('Daily Read day', () => {
  it('rates the day like the NFL, up to 158.3', () => {
    expect(passerRating({ att: 0, comp: 0, yds: 0, td: 0, int: 0 })).toBe(0)
    expect(passerRating({ att: 5, comp: 5, yds: 120, td: 4, int: 0 })).toBe(PERFECT_RATING)
    expect(passerRating({ att: 30, comp: 20, yds: 250, td: 2, int: 1 })).toBe(100.7)
    expect(passerRating({ att: 5, comp: 0, yds: 0, td: 0, int: 5 })).toBe(0)
  })

  it('leaves sacks out of the attempts', () => {
    const line = dayLine([
      { outcome: { result: 'sack', yards: -7, flight: null, by: null }, yards: -7, td: false },
      { outcome: { result: 'complete', yards: 12, flight: null, by: null }, yards: 12, td: false },
    ] as Grade[])
    expect(line).toMatchObject({ att: 1, comp: 1, yds: 12, sacks: 1 })
  })

  it('hands out medals and ranks by rating', () => {
    expect(medalFor(PERFECT_RATING)).toBe('gold')
    expect(medalFor(118)).toBe('gold')
    expect(medalFor(117.9)).toBe('silver')
    expect(medalFor(90)).toBe('silver')
    expect(medalFor(60)).toBe('bronze')
    expect(medalFor(59.9)).toBeNull()
    expect(rankFor(PERFECT_RATING)).toBe('Perfect day')
    expect(rankFor(131)).toBe('Franchise QB')
    expect(rankFor(10)).toBe('Camp arm')
    for (const rating of [0, 60, 90, 118, PERFECT_RATING]) {
      expect(oneLiner(medalFor(rating), rating)).not.toMatch(DASHES)
    }
  })

  it('puts every daily snap somewhere on the field with room to score, or goal to go', () => {
    for (const key of ['2026-12-11', '2026-12-12', '2027-01-01']) {
      for (const spec of dailySnaps(key)) {
        expect(spec.toGoal).toBeDefined()
        if (goalToGo(spec)) {
          expect(spec.distance).toBe(toGoalOf(spec))
          expect(toGoalOf(spec)).toBeLessThanOrEqual(10)
        } else {
          expect(toGoalOf(spec)).toBeGreaterThanOrEqual(spec.distance + 4)
        }
      }
    }
    expect(spotText({ ...base, toGoal: 17 })).toBe('Their 17')
    expect(spotText({ ...base, toGoal: 65 })).toBe('Own 35')
    expect(spotText({ ...base, toGoal: undefined })).toBe('Midfield')
    const rng = createRng(7)
    const placed = withFieldPosition(base, rng)
    expect(goalToGo(placed) || toGoalOf(placed) >= base.distance + 4).toBe(true)
    expect(practiceSnap(createRng(3)).toGoal).toBeDefined()
  })

  it('counts a streak of days finished on the day, and skips days played late', () => {
    const onTime = new Set(['2026-12-20', '2026-12-19', '2026-12-18'])
    expect(streakFrom('2026-12-20', (d) => onTime.has(d))).toBe(3)
    // Not finished today yet: the streak still counts through yesterday.
    expect(streakFrom('2026-12-21', (d) => onTime.has(d))).toBe(3)
    // A late day breaks it, since the checker only passes days played on time.
    const gap = new Set(['2026-12-20', '2026-12-18'])
    expect(streakFrom('2026-12-20', (d) => gap.has(d))).toBe(1)
  })

  it('shares the rating and a dot for each snap', () => {
    const snap = buildSnap(base, 'left')
    const sack = gradeSnap(snap, {
      play: { kind: 'sack' },
    })
    const text = shareTextV2('2026-12-14', [sack, sack, sack, sack, sack])
    const lines = text.split('\n')
    expect(lines[0]).toBe('Daily Read No. 4: 0.0 passer rating')
    expect(lines[1]).toBe('⬛⬛⬛⬛⬛')
    expect(lines[2]).toBe('0/5 right reads, 0 perfect snaps')
    expect(text).not.toMatch(DASHES)
    expect(summarize([sack]).points).toBe(0)
  })

  it('writes player copy without dashes', () => {
    for (const say of Object.values(VERDICT_SAY)) expect(say).not.toMatch(DASHES)
    for (const item of LOCKER) {
      expect(item.name).not.toMatch(DASHES)
      expect(item.say).not.toMatch(DASHES)
    }
  })
})

describe('Daily Read results from everyone', () => {
  const stats = (players: number): DayStats => ({
    players,
    pointsSum: players * 300,
    histogram: {
      [histBucket(500)]: Math.ceil(players / 2),
      [histBucket(100)]: Math.floor(players / 2),
    },
    snaps: [{ players, perfect: 3, targets: { X: 2, Y: players - 2 } }],
  })

  it('shows nothing until enough people have played', () => {
    const few = stats(MIN_PLAYERS - 1)
    expect(topPercent(few, 500)).toBeNull()
    expect(averagePoints(few)).toBeNull()
    expect(snapStats(few, 0)).toBeNull()
    expect(topPercent(null, 500)).toBeNull()
  })

  it('works out where you stand once there are enough', () => {
    const many = stats(40)
    expect(averagePoints(many)).toBe(300)
    expect(topPercent(many, 100)).toBe(50)
    expect(topPercent(many, 500)).toBe(1)
    const snap = snapStats(many, 0)
    expect(snap).not.toBeNull()
    if (snap != null) expect(mostThrown(snap)).toEqual({ target: 'Y', share: 95 })
    expect(histBucket(-200)).toBe(0)
    expect(histBucket(1000)).toBe(60)
  })
})

describe('Daily Read stays its own game', () => {
  it('uses Scheme HQ wording only', () => {
    const dir = join(__dirname, '..', 'src', 'daily')
    for (const file of readdirSync(dir)) {
      const text = readFileSync(join(dir, file), 'utf8')
      expect(text, file).not.toMatch(/\b(dimes?|nickel|penny|qbdimes)\b/i)
      expect(text, file).not.toMatch(/hudl/i)
    }
  })
})
