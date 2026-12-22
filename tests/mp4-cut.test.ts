import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { clipSamples, keyframeTimes, readVideoIndex, writeClip } from '../src/film/mp4Cut'
import { decoderDescription, segmentPlays, type MotionSample } from '../src/film/findPlays'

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
    Array.from({ length: seconds * 2 }, (_, i) => ({ t: i / 2, diff: fn(i / 2) }))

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
    expect(plays[0]!.start).toBeCloseTo(18, 0)
    expect(plays[0]!.end).toBeCloseTo(29, 0)
    expect(plays[1]!.start).toBeCloseTo(58, 0)
  })
})
