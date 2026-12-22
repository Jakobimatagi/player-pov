import { describe, expect, it } from 'vitest'
import { fieldConfig } from '../src/field/fieldConfig'
import { invert, project, projectW, type Mat3, type Point } from '../src/vision/calibrate'
import { autoCalibrate, autoCalibrateAnyRule } from '../src/vision/autoCalibrate'
import { syntheticPlay, type SimFrame } from './support/syntheticFilm'

const cfg = fieldConfig('NFHS')

function fieldPixels(f: SimFrame): Point[] {
  const G = invert(f.H)
  const out: Point[] = []
  for (let x = 30; x <= 90; x += 3) {
    for (let y = 3; y <= 50; y += 4) {
      const q = projectW(G, { x, y })
      if (q.w > 0 && q.x >= 0 && q.y >= 0 && q.x < f.img.width && q.y < f.img.height) out.push(q)
    }
  }
  return out
}

/** Worst yards between two fits once the whole 5-yard step between them is taken out. */
function offBy(found: Mat3, truth: Mat3, pixels: readonly Point[]): { shift: number; err: number } {
  const dx = pixels.map((p) => project(found, p).x - project(truth, p).x)
  const mean = dx.reduce((a, b) => a + b, 0) / dx.length
  const shift = Math.round(mean / 5) * 5
  let err = 0
  for (const p of pixels) {
    const a = project(found, p)
    const b = project(truth, p)
    err = Math.max(err, Math.hypot(a.x - shift - b.x, a.y - b.y))
  }
  return { shift, err }
}

describe('autoCalibrate', () => {
  for (const [w, h] of [
    [480, 270],
    [640, 360],
  ] as const) {
    it(`fits the field with no taps at ${w}×${h}, up to a 5-yard step`, () => {
      const frames = [...syntheticPlay({ cfg, width: w, height: h, fps: 2, seconds: 3, panYd: 20 })]
      let fitted = 0
      for (const f of frames) {
        const found = autoCalibrate(f.img, cfg)
        // The snap frame always fits; later, zoomed-in frames may give up (the tap is the fallback).
        if (f.t === 0) expect(found).not.toBeNull()
        if (found == null) continue
        fitted++
        const { err } = offBy(found.H, f.H, fieldPixels(f))
        expect(err).toBeLessThan(1)
      }
      expect(fitted).toBeGreaterThanOrEqual(frames.length - 1)
    })
  }

  it('tells college hashes from high school ones when a sideline is in view', () => {
    for (const truth of ['NCAA', 'NFHS'] as const) {
      const f = [
        ...syntheticPlay({ cfg: fieldConfig(truth), width: 640, height: 360, fps: 1, seconds: 0 }),
      ][0]!
      expect(autoCalibrateAnyRule(f.img, 'NFHS')?.rule).toBe(truth)
      expect(autoCalibrateAnyRule(f.img, 'NCAA')?.rule).toBe(truth)
    }
  })

  it('gives up on a frame with no field', () => {
    const img = { width: 64, height: 36, data: new Uint8ClampedArray(64 * 36 * 4).fill(40) }
    expect(autoCalibrate(img, cfg)).toBeNull()
  })
})
