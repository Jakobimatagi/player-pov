import { describe, expect, it } from 'vitest'
import { fieldConfig } from '../src/field/fieldConfig'
import { calibrate, invert, projectW, type Mat3, type Point } from '../src/vision/calibrate'
import { FieldFollower, fitDistance } from '../src/vision/fieldFollow'
import { track } from '../src/vision/track'
import { syntheticPlay, type SimFrame } from './support/syntheticFilm'

const cfg = fieldConfig('NFHS')

/** Pixels on the field near the action, to compare two fits over. */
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

function snapCalibration(f: SimFrame): Mat3 {
  const G = invert(f.H)
  const marks = [
    { x: 35, y: cfg.hashY[0] },
    { x: 35, y: cfg.hashY[1] },
    { x: 45, y: cfg.hashY[1] },
    { x: 45, y: cfg.hashY[0] },
  ]
  return calibrate(marks.map((m) => ({ image: projectW(G, m), field: m })))
}

describe('FieldFollower on a synthetic panning play', () => {
  // 3 s at 10 fps (the app's sample rate), the camera pans 20 yd and zooms in 1.25×.
  const frames = [
    ...syntheticPlay({ cfg, width: 480, height: 270, fps: 10, seconds: 3, panYd: 20 }),
  ]
  const snapH = snapCalibration(frames[0]!)
  const follower = new FieldFollower(snapH, { cfg })
  const fits = frames.map((f, i) => (i === 0 ? { H: snapH, ok: true } : follower.next(f.img)))

  it('keeps the field within half a yard on every frame', () => {
    for (const [i, f] of frames.entries()) {
      expect(fits[i]!.ok).toBe(true)
      expect(fitDistance(fits[i]!.H, f.H, fieldPixels(f))).toBeLessThan(0.5)
    }
  })

  it('is what the snap calibration alone gets wrong', () => {
    const last = frames[frames.length - 1]!
    expect(fitDistance(snapH, last.H, fieldPixels(last))).toBeGreaterThan(5)
  })

  it('lets the tracker use a fit per frame', () => {
    const dets = frames.map((f) => ({
      t: f.t,
      detections: f.feet
        .filter((p) => p.px.x > 0 && p.px.x < f.img.width && p.px.y > 0 && p.px.y < f.img.height)
        .map((p) => ({ box: p.box, score: 0.9 })),
    }))
    const wr = frames[0]!.feet.find((p) => p.id === 'o:WR2')!
    const seeds = [{ id: wr.id, team: 'offense' as const, position: 'WR' as const, at: wr.field }]
    const result = track((_f, i) => fits[i]!.H, seeds, dets, { snapT: 0 })
    const end = result.players[0]!.points.at(-1)!
    const truth = frames.at(-1)!.feet.find((p) => p.id === wr.id)!.field
    expect(Math.hypot(end.x - truth.x, end.y - truth.y)).toBeLessThan(1)
  })
})
