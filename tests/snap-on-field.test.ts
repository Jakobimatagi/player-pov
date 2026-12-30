import { describe, expect, it } from 'vitest'
import {
  fieldMotionShare,
  findSnapOnField,
  lineBand,
  snapFromMotion,
} from '../src/vision/snapOnField'
import type { MotionFrame } from '../src/vision/autoSnap'
import type { Mat3 } from '../src/vision/calibrate'

const I: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]

/** A seeded random number, so the jitter is the same every run. */
function rng(seed: number) {
  let s = seed >>> 0
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32
}

/**
 * A play in field yards (the homography is the identity, so a box's foot is its yard spot):
 * 22 players, a still crowd off the field that outnumbers them, detector jitter, and options for
 * a defensive shift and a receiver in motion before the snap.
 */
function play(opts: {
  snap: number
  shift?: [number, number]
  motion?: [number, number]
  seconds?: number
  fps?: number
  seed?: number
}): MotionFrame[] {
  const fps = opts.fps ?? 10
  const rand = rng(opts.seed ?? 7)
  const los = 40
  const offense = [
    ...[-4, -2, 0, 2, 4].map((dy) => ({ x: los - 0.6, y: 26 + dy, vx: -1, vy: 0 })),
    { x: los - 5, y: 26, vx: -2, vy: 0 },
    { x: los - 7, y: 26, vx: 0, vy: 3 },
    { x: los - 0.8, y: 33, vx: 6, vy: 0 },
    { x: los - 1, y: 8, vx: 7, vy: 0 },
    { x: los - 1, y: 46, vx: 7, vy: 0 },
    { x: los - 1, y: 40, vx: 6, vy: -1 },
  ]
  const defense = [
    ...[-3, -1, 1, 3].map((dy) => ({ x: los + 1, y: 26 + dy, vx: -1, vy: 0 })),
    ...[-5, 0, 5].map((dy) => ({ x: los + 5, y: 26 + dy, vx: 1, vy: 1 })),
    { x: los + 7, y: 8, vx: 4, vy: 0 },
    { x: los + 7, y: 46, vx: 4, vy: 0 },
    { x: los + 12, y: 18, vx: 3, vy: 0 },
    { x: los + 12, y: 36, vx: 3, vy: 0 },
  ]
  // Benches, staff and cheerleaders, standing still past the sidelines.
  const crowd = Array.from({ length: 30 }, (_, i) => ({ x: 10 + i * 3, y: i % 2 ? -3 : 56 }))
  const frames: MotionFrame[] = []
  const box = (x: number, y: number) => ({
    box: { x: x - 0.3, y: y - 2, w: 0.6, h: 2 },
    score: 0.8,
  })
  for (let k = 0; k <= (opts.seconds ?? 6) * fps; k++) {
    const t = k / fps
    const run = Math.max(0, t - opts.snap)
    const jitter = () => (rand() - 0.5) * 0.1
    const dets = [
      ...offense.map((p, i) => {
        let y = p.y
        if (opts.motion && i === 9 && t > opts.motion[0])
          y += 5 * (Math.min(t, opts.motion[1]) - opts.motion[0])
        return box(p.x + p.vx * run + jitter(), y + p.vy * run + jitter())
      }),
      ...defense.map((p, i) => {
        let x = p.x
        if (opts.shift && i >= 4 && i < 7 && t > opts.shift[0])
          x += 4 * (Math.min(t, opts.shift[1]) - opts.shift[0])
        return box(x + p.vx * run + jitter(), p.y + p.vy * run + jitter())
      }),
      ...crowd.map((p) => box(p.x + jitter(), p.y + jitter())),
    ]
    frames.push({ t, detections: dets })
  }
  return frames
}

const Hs = (frames: MotionFrame[]) => frames.map(() => I)

describe('snap on the field', () => {
  it('finds the lines', () => {
    expect(
      lineBand([
        { x: 40, y: 20 },
        { x: 40.5, y: 22 },
        { x: 41, y: 24 },
        { x: 39, y: 26 },
        { x: 10, y: 5 },
      ]),
    ).toBeCloseTo(40, 0)
  })

  it('counts a still crowd off the field as nothing', () => {
    const frames = play({ snap: 99 })
    const shares = findSnapOnField(frames, Hs(frames))!.motion.map((m) => m.share)
    expect(Math.max(...shares)).toBeLessThan(0.15)
  })

  it('finds the snap within a frame, with a crowd that outnumbers the players', () => {
    const frames = play({ snap: 2.7 })
    const g = findSnapOnField(frames, Hs(frames))!
    expect(Math.abs(g.t - 2.7)).toBeLessThanOrEqual(0.1 + 1e-9)
    expect(g.confidence).toBeGreaterThan(0.5)
  })

  it('is not fooled by a defensive shift or a receiver in motion before the snap', () => {
    const frames = play({ snap: 3.2, shift: [1.0, 1.8], motion: [2.0, 3.2], seed: 11 })
    const g = findSnapOnField(frames, Hs(frames))!
    expect(Math.abs(g.t - 3.2)).toBeLessThanOrEqual(0.1 + 1e-9)
  })

  it('works at the first frame and late in a long clip', () => {
    for (const snap of [0.6, 6.5]) {
      const frames = play({ snap, seconds: 9, seed: 3 })
      const g = findSnapOnField(frames, Hs(frames))!
      expect(Math.abs(g.t - snap)).toBeLessThanOrEqual(0.1 + 1e-9)
    }
  })

  it('still gives a best guess, marked unsure, when nothing clearly starts', () => {
    const frames = play({ snap: 99, shift: [1, 1.5] })
    const g = findSnapOnField(frames, Hs(frames))
    expect(g).not.toBeNull()
    expect(g!.confidence).toBeLessThan(0.5)
  })

  it('skips frames with no field fit', () => {
    const frames = play({ snap: 2.7 })
    const g = findSnapOnField(
      frames,
      frames.map((_, i) => (i % 7 === 3 ? null : I)),
    )!
    expect(Math.abs(g.t - 2.7)).toBeLessThanOrEqual(0.2 + 1e-9)
    expect(
      findSnapOnField(
        frames,
        frames.map(() => null),
      ),
    ).toBeNull()
  })

  it('counts movers among matched players, the line counting double', () => {
    const line = [0, 2, 4, 6].map((y) => ({ x: 40, y: 20 + y }))
    const wide = [
      { x: 30, y: 5 },
      { x: 30, y: 48 },
    ]
    const still = fieldMotionShare([...line, ...wide], [...line, ...wide], 0.1)
    expect(still).toBe(0)
    const fired = fieldMotionShare(
      [...line, ...wide],
      [...line.map((p) => ({ x: p.x - 0.5, y: p.y })), ...wide],
      0.1,
    )
    expect(fired).toBeCloseTo(12 / 14, 5)
  })

  it('reads a share curve', () => {
    const motion = Array.from({ length: 40 }, (_, k) => ({ t: k / 10, share: k >= 20 ? 0.8 : 0.1 }))
    expect(snapFromMotion(motion)!.t).toBeCloseTo(2, 5)
  })
})
