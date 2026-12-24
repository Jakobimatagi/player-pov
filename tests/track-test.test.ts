import { describe, expect, it } from 'vitest'
import { project, type Mat3 } from '../src/vision/calibrate'
import { fullSizeH, homographyAt, scaledH, seedsFromSnap, splitTeams } from '../src/film/trackTest'

const H: Mat3 = [0.05, 0.01, 10, 0.002, 0.06, -5, 0.00001, 0.0002, 1]

describe('scaled homographies', () => {
  it('maps the same scene point from a half-size copy', () => {
    const half = scaledH(H, 0.5)
    const a = project(H, { x: 800, y: 600 })
    const b = project(half, { x: 400, y: 300 })
    expect(b.x).toBeCloseTo(a.x, 6)
    expect(b.y).toBeCloseTo(a.y, 6)
    const back = fullSizeH(half, 0.5)
    const c = project(back, { x: 800, y: 600 })
    expect(c.x).toBeCloseTo(a.x, 6)
  })
})

describe('splitTeams', () => {
  it('puts red jerseys and white jerseys in different groups', () => {
    const red = { r: 170, g: 30, b: 35 }
    const white = { r: 235, g: 235, b: 232 }
    const labels = splitTeams([red, white, red, white, white])
    expect(labels[0]).toBe(labels[2])
    expect(labels[1]).toBe(labels[3])
    expect(labels[0]).not.toBe(labels[1])
  })
})

describe('seedsFromSnap', () => {
  it('keeps players on the field, best first', () => {
    const I: Mat3 = [0.1, 0, 0, 0, 0.1, 0, 0, 0, 1] // 10 px per yard
    const det = (x: number, y: number, score: number) => ({
      box: { x: x - 5, y: y - 20, w: 10, h: 20 },
      score,
    })
    const seeds = seedsFromSnap(
      I,
      { t: 0, detections: [det(300, 200, 0.6), det(400, 250, 0.9), det(5000, 200, 0.95)] },
      () => ({ r: 200, g: 200, b: 200 }),
    )
    expect(seeds.map((s) => s.at)).toEqual([
      { x: 40, y: 25 },
      { x: 30, y: 20 },
    ])
  })
})

describe('homographyAt', () => {
  it('uses the fit of the last frame at or before the time', () => {
    const A = H
    const B = scaledH(H, 0.5)
    expect(homographyAt([0, 0.1, 0.2], [A, B, A], 0.15)).toBe(B)
    expect(homographyAt([0, 0.1], [A, B], -1)).toBe(A)
  })
})
