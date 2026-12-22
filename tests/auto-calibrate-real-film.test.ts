import { describe, expect, it } from 'vitest'
import { fieldConfig, HASH_Y, type HashRule } from '../src/field/fieldConfig'
import { multiply, type Mat3 } from '../src/vision/calibrate'
import { evenRun, hashRuleFromFit } from '../src/vision/autoCalibrate'
import { imageToFieldH } from './support/syntheticFilm'

/** A line through (x, 200) leaning `deg` off upright. */
const line = (x: number, deg: number, cover: number) => {
  const a = (deg * Math.PI) / 180
  const [nx, ny] = [Math.cos(a), Math.sin(a)]
  return { nx, ny, rho: nx * x + ny * 207, cover, halfWidth: 1 }
}

describe('evenRun on what real film gives', () => {
  // The lines found on a real play: five yard lines, and the rest from jerseys and a logo.
  const yard = [
    [128, 55, 0.8],
    [244, 52, 0.93],
    [358, 48, 0.95],
    [472, 43, 0.9],
    [586, 38, 0.72],
  ] as const
  const junk = [
    [227, 55, 0.43],
    [261, 47, 0.42],
    [294, 163, 0.41],
    [333, 53, 0.35],
    [345, 51, 0.36],
    [401, 55, 0.36],
    [465, 46, 0.46],
  ] as const

  it('keeps the yard lines and leaves the jerseys and logo out', () => {
    const run = evenRun(
      [...yard, ...junk].map(([x, d, c]) => line(x, d, c)),
      55,
      359,
      640,
    )
    const xs = run.map((l) => Math.round((l.rho - l.ny * 207) / l.nx))
    for (const [x] of yard) expect(xs.some((v) => Math.abs(v - x) <= 5)).toBe(true)
    expect(xs.length).toBeLessThanOrEqual(6)
  })

  it('will not call two lines a field', () => {
    expect(evenRun([line(128, 55, 0.8), line(244, 52, 0.9)], 55, 359, 640)).toHaveLength(0)
  })
})

describe('hashRuleFromFit', () => {
  /** The fit a page assuming `assumed` would make of a field painted with `truth` hashes. */
  const fitAs = (truth: HashRule, assumed: HashRule, lookX: number): Mat3 => {
    const cam = { at: [60, -45, 28] as [number, number, number], look: { x: lookX, y: 26 } }
    const H = imageToFieldH({ ...cam, focal: 1300, width: 640, height: 360 })
    const [t0, t1] = HASH_Y[truth]
    const [a0, a1] = HASH_Y[assumed]
    const k = (a1 - a0) / (t1 - t0)
    return multiply([1, 0, 0, 0, k, a0 - k * t0, 0, 0, 1], H)
  }
  for (const truth of ['NFHS', 'NCAA'] as const) {
    for (const assumed of ['NFHS', 'NCAA'] as const) {
      it(`reads ${truth} hashes when the page assumed ${assumed}`, () => {
        const H = fitAs(truth, assumed, 20)
        expect(hashRuleFromFit(H, fieldConfig(assumed), 640, 360)).toBe(truth)
      })
    }
  }

  it('settles nothing when the camera is square to the field', () => {
    expect(hashRuleFromFit(fitAs('NCAA', 'NFHS', 61), fieldConfig('NFHS'), 640, 360)).toBeNull()
  })
})
