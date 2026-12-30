import { describe, expect, it } from 'vitest'
import {
  breakdownYardLine,
  carryYards,
  findGoalLine,
  readDigit,
  readNumber,
  readYards,
  tickShare,
  yardLineLabel,
  yardLineOf,
  type Sample,
} from '../src/vision/yardAnchor'
import { HASH_Y } from '../src/field/fieldConfig'
import { losYardLine } from '../src/chart/autoChartLabels'
import type { StoredAuto } from '../src/data/clipTracks'

const WIDTH = 160 / 3
const HASH = HASH_Y.NCAA

/** Block digits, 5 wide and 7 tall, top row first. */
const GLYPH: Record<number, string[]> = {
  0: ['#####', '#...#', '#...#', '#...#', '#...#', '#...#', '#####'],
  1: ['..#..', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  2: ['#####', '....#', '....#', '#####', '#....', '#....', '#####'],
  3: ['#####', '....#', '....#', '#####', '....#', '....#', '#####'],
  4: ['#...#', '#...#', '#...#', '#####', '....#', '....#', '....#'],
  5: ['#####', '#....', '#....', '#####', '....#', '....#', '#####'],
}

/** Ink of a digit drawn in a box, read the right way up (u right, v up). */
function digitInk(d: number, u: number, v: number): boolean {
  if (u < 0 || u >= 1 || v < 0 || v >= 1) return false
  const row = GLYPH[d]![6 - Math.floor(v * 7)]!
  return row[Math.floor(u * 5)] === '#'
}

interface FieldOpts {
  /** True field x in view. */
  view: [number, number]
  /** Block letters in the end zones, over the hash rows. */
  letters?: boolean
  numbers?: boolean
}

/** Paint of a drawn field, true field yards. */
function paint(x: number, y: number, opts: FieldOpts): boolean {
  if (y < 0 || y > WIDTH) return false
  // Yard lines, goal line to goal line.
  for (let L = 10; L <= 110; L += 5) if (Math.abs(x - L) <= 0.06) return true
  const inField = x > 10 && x < 110
  // Hash ticks every yard between the goal lines.
  if (inField)
    for (const hy of HASH)
      if (Math.abs(y - hy) <= 0.33 && Math.abs(x - Math.round(x)) <= 0.06) return true
  if (opts.letters && !inField)
    for (const hy of HASH) if (Math.abs(y - hy) <= 0.8 && x % 3 < 2.2) return true
  if (opts.numbers !== false)
    for (let L = 20; L <= 100; L += 10) {
      const n = L <= 60 ? L - 10 : 110 - L
      const tens = n / 10
      const arrowLeft = L < 60
      for (const side of ['near', 'far'] as const) {
        // Near side read from y = 0: u along +x, v up toward the far side. Far side turned round.
        const y0 = side === 'near' ? 7.3 : WIDTH - 9.3
        const v0 = (y - y0) / 2
        const v = side === 'near' ? v0 : 1 - v0
        const u = (xx: number) => (side === 'near' ? xx : -xx)
        const d = u(x - L)
        if (digitInk(tens, (-d - 0.45) / 1.3 > 0 ? 1 - (-d - 0.45) / 1.3 : -1, v)) return true
        if (digitInk(0, (d - 0.45) / 1.3, v)) return true
        // The arrow, on the nearer goal line's side, at the middle of the digits.
        const out = arrowLeft ? L - x : x - L
        if (n !== 50 && out >= 2 && out <= 2.6 && Math.abs(v - 0.5) <= 0.1 * (2.6 - out) * 4)
          return true
      }
    }
  return false
}

/** The field as a fit sees it: its x is the true x plus `offset` (a 5-yard step error). */
function fit(offset: number, opts: FieldOpts): Sample {
  return (x, y) => {
    const t = x - offset
    if (t < opts.view[0] || t > opts.view[1] || y < 0 || y > WIDTH) return -1
    return paint(t, y, opts) ? 1 : 0
  }
}

const LINES = Array.from({ length: 25 }, (_, i) => i * 5)

describe('telling the yard lines apart', () => {
  it('finds ticks in a gap of a hash row and none in an end zone', () => {
    const s = fit(0, { view: [0, 50] })
    expect(tickShare(s, 15, HASH[0])).toBe(1)
    expect(tickShare(s, 0, HASH[0])).toBe(0)
  })

  it('reads the left goal line, the 10 and the 20 near an end zone', () => {
    const s = fit(15, { view: [2, 36], letters: true })
    expect(findGoalLine(s, LINES, HASH)).toEqual({ line: 25, endZone: 'left' })
    const read = readYards(s, LINES, HASH)
    expect(read?.shift).toBe(-15)
    expect(read?.from).toBe('goal line')
    expect(read?.detail).toContain('the left goal line')
  })

  it('reads the right goal line', () => {
    const s = fit(-10, { view: [86, 118] })
    expect(findGoalLine(s, LINES, HASH)).toEqual({ line: 100, endZone: 'right' })
    expect(readYards(s, LINES, HASH)?.shift).toBe(10)
  })

  it('reads the numbers at midfield, where no goal line is in view', () => {
    const s = fit(5, { view: [36, 76] })
    const read = readYards(s, LINES, HASH)
    expect(read).toMatchObject({ shift: -5, from: 'numbers' })
    expect(read?.detail).toContain('40')
  })

  it('reads every tens digit on both sides of the field', () => {
    const s = fit(0, { view: [0, 120] })
    for (const [L, value, arrow] of [
      [20, 10, 'left'],
      [30, 20, 'left'],
      [40, 30, 'left'],
      [50, 40, 'left'],
      [60, 50, null],
      [80, 30, 'right'],
    ] as const)
      for (const side of ['near', 'far'] as const)
        expect(readNumber(s, L, side)).toEqual({ line: L, value, arrow, side })
  })

  it("doesn't take end zone lettering for hash ticks", () => {
    const s = fit(0, { view: [0, 30], letters: true, numbers: false })
    expect(tickShare(s, 5, HASH[0])).toBe(0)
    expect(findGoalLine(s, LINES, HASH)?.line).toBe(10)
  })

  it('says nothing when only plain yard lines are in view', () => {
    const s = fit(15, { view: [62, 68] })
    expect(readYards(s, LINES, HASH)).toBeNull()
  })

  it('says nothing for a blob that is no digit', () => {
    expect(readDigit(() => 1, 0.7)).toBeNull()
  })
})

describe('carrying the yard lines over from the last play', () => {
  const pts = [0, 1, 2, 3, 4, 5].map((i) => ({ x: i * 100, y: 300 + i * 50 }))
  const fitA = (p: { x: number; y: number }) => ({ x: p.x / 20, y: p.y / 20 })

  it('carries a whole number of 5-yard steps when the camera stayed', () => {
    const last = (p: { x: number; y: number }) => ({ x: p.x / 20 - 15.3, y: p.y / 20 + 0.2 })
    expect(carryYards(fitA, last, pts)).toBe(-15)
  })

  it('carries nothing once the camera has moved', () => {
    const moved = (p: { x: number; y: number }) => ({ x: p.x / 25 + 3, y: p.y / 20 })
    expect(carryYards(fitA, moved, pts)).toBeNull()
  })
})

describe('the line of scrimmage on the chart', () => {
  it('counts from the offense goal line', () => {
    expect(yardLineOf({ losX: 22, direction: -1 })).toBe(88)
    expect(yardLineOf({ losX: 45, direction: 1 })).toBe(35)
    expect(yardLineLabel(88)).toBe('Opp 12')
    expect(yardLineLabel(35)).toBe('Own 35')
    expect(yardLineLabel(50)).toBe('50')
  })

  it("reads the coach's breakdown from their team's side", () => {
    expect(breakdownYardLine(-35, 'offense')).toBe(35)
    expect(breakdownYardLine(12, 'offense')).toBe(88)
    expect(breakdownYardLine(-35, 'defense')).toBe(65)
    expect(breakdownYardLine(50, 'defense')).toBe(50)
    expect(breakdownYardLine(12, null)).toBeNull()
  })

  const base: StoredAuto = {
    chart: null,
    steps: {},
    notes: [],
    oursOn: null,
    corrections: [],
  }

  it("takes the coach's fix first, then the film, then the breakdown", () => {
    const clip = { yardLine: 20, side: 'offense' as const }
    expect(losYardLine({ ...base, yard: { line: 73, from: null } }, clip)).toBe(80)
    expect(losYardLine({ ...base, yard: { line: 88, from: 'goal line' } }, clip)).toBe(88)
    expect(
      losYardLine(
        {
          ...base,
          yard: { line: 88, from: 'goal line' },
          corrections: [{ field: 'yardLine', auto: '88', coach: '83' }],
        },
        clip,
      ),
    ).toBe(83)
    expect(
      losYardLine({ ...base, yard: { line: 73, from: null } }, { yardLine: null, side: null }),
    ).toBeNull()
  })
})
