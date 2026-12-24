import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { clipSamples, keyframeTimes, readVideoIndex, writeClip } from '../src/film/mp4Cut'
import {
  compareThumbs,
  decoderDescription,
  marksFile,
  playsFromMarks,
  segmentPlays,
  type MotionSample,
} from '../src/film/findPlays'

// 6 s of a test pattern, 160×90, 30 fps, H.264 with B-frames, a keyframe every second.
const fixture = (name: string) =>
  new Blob([readFileSync(new URL(`./fixtures/video/${name}`, import.meta.url))])

describe('readVideoIndex', () => {
  for (const name of ['moov-end.mp4', 'moov-start.mp4']) {
    it(`reads the frame index without the media data (${name})`, async () => {
      const index = await readVideoIndex(fixture(name))
      expect(index.codec).toMatch(/^avc1/)
      expect([index.width, index.height]).toEqual([160, 90])
      expect(index.samples).toHaveLength(180)
      expect(index.duration).toBeCloseTo(6, 1)
      expect(keyframeTimes(index).map((t) => Math.round(t * 1000) / 1000)).toEqual([
        0, 1, 2, 3, 4, 5,
      ])
      expect(decoderDescription(index.stsd)?.[0]).toBe(1) // avcC version
    })
  }
})

describe('clipSamples', () => {
  it('starts on the keyframe before the start and stops before the keyframe after the end', async () => {
    const index = await readVideoIndex(fixture('moov-end.mp4'))
    const { from, to } = clipSamples(index, 1.5, 3.2)
    expect(index.samples[from]!.sync).toBe(true)
    expect(from).toBe(30) // the keyframe at 1 s
    expect(index.samples[to]!.sync).toBe(true)
    expect(to).toBe(120) // the keyframe at 4 s
  })
})

describe('writeClip', () => {
  it('writes a plain MP4 that reads back with the right frames', async () => {
    const index = await readVideoIndex(fixture('moov-end.mp4'))
    const clip = await writeClip(fixture('moov-end.mp4'), index, 2, 3.5)
    const back = await readVideoIndex(clip)
    expect(back.samples).toHaveLength(60)
    expect(back.samples[0]!.sync).toBe(true)
    expect(back.duration).toBeCloseTo(2, 1)
    // The frames' bytes are the source's, untouched.
    const src = new Uint8Array(await fixture('moov-end.mp4').arrayBuffer())
    const out = new Uint8Array(await clip.arrayBuffer())
    const a = index.samples[60]!
    const b = back.samples[0]!
    expect(out.slice(b.offset, b.offset + b.size)).toEqual(src.slice(a.offset, a.offset + a.size))
  })
})

describe('segmentPlays', () => {
  const signal = (fn: (t: number) => number, seconds: number): MotionSample[] =>
    Array.from({ length: seconds * 2 }, (_, i) => {
      const v = fn(i / 2)
      return { t: i / 2, diff: v, residual: v, camera: 0 }
    })

  it('reads play-by-play recordings as one play per stretch between cuts', () => {
    // A cut every 9 s, quiet-ish film in between.
    const samples = signal((t) => (t > 0 && t % 9 === 0 ? 90 : 3 + (t % 2)), 90)
    const plays = segmentPlays(samples, 90)
    expect(plays.length).toBeGreaterThanOrEqual(9)
    for (const p of plays) expect(p.end - p.start).toBeCloseTo(9, 0)
  })

  it('finds busy stretches in continuous film', () => {
    // Plays (high change) at 20–28 s and 60–66 s; walking around otherwise.
    const busy = (t: number) => (t >= 20 && t < 28) || (t >= 60 && t < 66)
    const samples = signal((t) => (busy(t) ? 14 : 3) + ((t * 7) % 2), 100)
    const plays = segmentPlays(samples, 100)
    expect(plays).toHaveLength(2)
    // A second or so before the burst, a second and a half after it.
    expect(plays[0]!.start).toBeGreaterThan(16)
    expect(plays[0]!.start).toBeLessThan(20)
    expect(plays[0]!.end).toBeGreaterThan(27)
    expect(plays[0]!.end).toBeLessThan(31)
    expect(plays[1]!.start).toBeGreaterThan(56)
    expect(plays[1]!.start).toBeLessThan(60)
  })
})

describe('compareThumbs', () => {
  it('sees a pan as camera motion, not player motion', () => {
    const w = 80
    const h = 45
    const pattern = (shift: number) =>
      Uint8Array.from({ length: w * h }, (_, i) => {
        const x = (i % w) + shift
        const y = Math.floor(i / w)
        return (Math.sin(x * 0.7) * 60 + Math.cos(y * 0.9 + x * 0.2) * 50 + 128) | 0
      })
    const m = compareThumbs(pattern(0), pattern(3))
    expect(m.camera).toBe(3)
    expect(m.residual).toBeLessThan(1)
    expect(m.diff).toBeGreaterThan(20)
  })
})

describe('marks file', () => {
  it('round-trips the plays, with where the finder first put them', () => {
    const file = marksFile({ name: 'game.mp4', size: 10, duration: 60 }, [
      { start: 1.5, end: 9, kept: true, suggested: { start: 1, end: 10 } },
      { start: 20, end: 26.25, kept: false },
    ])
    const back = playsFromMarks(JSON.parse(JSON.stringify(file)))
    expect(back).toEqual([
      { start: 1.5, end: 9, kept: true, suggested: { start: 1, end: 10 } },
      { start: 20, end: 26.25, kept: false },
    ])
    expect(playsFromMarks({ format: 'other', plays: [] })).toBeNull()
  })
})
