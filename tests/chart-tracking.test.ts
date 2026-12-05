import { describe, expect, it } from 'vitest'
import { startChart } from '../src/chart/chartStart'
import {
  chartedSide,
  detectFrames,
  seedLooks,
  seedMarkers,
  seedsForClip,
  snapFromBall,
  trackMarkers,
  type SampledLike,
} from '../src/chart/trackPlay'
import { clipTracksJson, readClipTracks } from '../src/data/clipTracks'
import { compileChart } from '../src/editor/compileAdapter'
import { weakPoints } from '../src/editor/confidence'
import { createEditorState } from '../src/editor/state'
import { calibrate, invert, projectW, type Mat3, type Point } from '../src/vision/calibrate'
import type { FrameDetections as DetectorFrame } from '../src/vision/detection'
import { tracksToSource } from '../src/vision/toSource'
import { LINEMEN_ON_TEMPLATE, track, type SeedPlayer } from '../src/vision/track'
import { decodeTracks, encodeTracks } from '../src/vision/trackStore'

// A press-box Wide angle on a 1280×720 frame, between the 30s.
const H: Mat3 = calibrate([
  { image: { x: 100, y: 700 }, field: { x: 30, y: 0 } },
  { image: { x: 1180, y: 700 }, field: { x: 70, y: 0 } },
  { image: { x: 1000, y: 150 }, field: { x: 70, y: 53.333 } },
  { image: { x: 280, y: 150 }, field: { x: 30, y: 53.333 } },
])
const G = invert(H)
const FPS = 10

const offenseStart = startChart({
  name: 'Play 12',
  side: 'offense',
  formation: 'Trips Rt',
  templates: [],
})

/** A box the detector would draw around a player standing at `at`. */
function boxAt(at: Point) {
  const foot = projectW(G, at)
  const head = projectW(G, { x: at.x, y: at.y + 1 })
  const h = Math.max(20, Math.abs(foot.y - head.y) * 2.5)
  return { box: { x: foot.x - h / 4, y: foot.y - h, w: h / 2, h }, score: 0.9, foot }
}

/** Every seeded player runs straight downfield (offense) or backpedals (defense). */
function pathOf(seed: SeedPlayer, direction: 1 | -1) {
  const lineman = ['LT', 'LG', 'C', 'RG', 'RT'].includes(seed.position)
  const speed = lineman ? 0.3 : seed.team === 'offense' ? 5 : 3
  return (t: number): Point => ({ x: seed.at.x + direction * speed * t, y: seed.at.y })
}

class FakeFrame {
  closed = false
  close() {
    this.closed = true
  }
}

async function* framesFrom(
  times: readonly number[],
  made: FakeFrame[],
): AsyncGenerator<SampledLike & { frame: FakeFrame }> {
  for (const [index, t] of times.entries()) {
    const frame = new FakeFrame()
    made.push(frame)
    yield { index, t, frame }
  }
}

describe('chart tracking glue', () => {
  it('charts our defense on a defense clip and our offense otherwise', () => {
    expect(chartedSide('defense')).toBe('defense')
    expect(chartedSide('offense')).toBe('offense')
    expect(chartedSide(null)).toBe('offense')
  })

  it('seeds the 22 from the clip formation, facing either way', () => {
    const { offense, defense } = seedLooks(offenseStart)
    expect(offense.side).toBe('offense')
    expect(defense.side).toBe('defense')
    const right = seedsForClip(offenseStart, snapFromBall({ x: 50, y: 26.7 }, 1))
    const left = seedsForClip(offenseStart, snapFromBall({ x: 50, y: 26.7 }, -1))
    expect(right).toHaveLength(22)
    const qbR = right.find((s) => s.id === 'o:qb')!
    const qbL = left.find((s) => s.id === 'o:qb')!
    // The QB is behind the line: lower x going right, higher x going left.
    expect(qbR.at.x).toBeLessThan(50)
    expect(qbL.at.x).toBeGreaterThan(50)
    expect(seedMarkers(right)[0]).toMatchObject({ tone: 'offense' })

    const defenseStart = startChart({ name: 'D', side: 'defense', formation: null, templates: [] })
    const d = seedLooks(defenseStart)
    expect(d.offense.side).toBe('offense')
    expect(d.defense.side).toBe('defense')
    expect(seedsForClip(defenseStart, snapFromBall({ x: 50, y: 26.7 }, 1))).toHaveLength(22)
  })

  it('skips frames before the snap and closes them', async () => {
    const made: FakeFrame[] = []
    const seen: number[] = []
    const detector = {
      detect: async (_f: FakeFrame, at: { frameIndex: number; t: number }) => {
        seen.push(at.t)
        return {
          result: { frameIndex: at.frameIndex, t: at.t, width: 1280, height: 720, detections: [] },
        }
      },
    }
    const progress: number[] = []
    const frames = await detectFrames({
      frames: framesFrom([0, 0.1, 0.2, 0.3, 0.4], made),
      detector,
      snapT: 0.3,
      onProgress: (t) => progress.push(t),
    })
    expect(seen).toEqual([0.2, 0.3, 0.4].map((t) => expect.closeTo(t, 9)))
    expect(frames.map((f) => f.t)).toEqual(seen)
    expect(progress).toEqual(seen)
    expect(made.slice(0, 2).every((f) => f.closed)).toBe(true)
  })

  it('stops when cancelled', async () => {
    const controller = new AbortController()
    const made: FakeFrame[] = []
    const detector = {
      detect: async (_f: FakeFrame, at: { frameIndex: number; t: number }) => {
        controller.abort()
        return { result: { ...at, width: 1, height: 1, detections: [] } }
      },
    }
    await expect(
      detectFrames({
        frames: framesFrom([0, 0.1, 0.2], made),
        detector,
        snapT: 0,
        signal: controller.signal,
      }),
    ).rejects.toThrow(/cancelled/)
  })

  it('goes from a clip to a play in the editor: seed → detect → track → play', async () => {
    const snap = snapFromBall({ x: 45, y: 26.667 }, 1)
    const seeds = seedsForClip(offenseStart, snap)
    const paths = new Map(seeds.map((s) => [s.id, pathOf(s, 1)]))
    const snapT = 1
    const times = Array.from({ length: 31 }, (_, i) => i / FPS) // 0–3 s, snap at 1 s
    const made: FakeFrame[] = []
    const detector = {
      detect: async (_f: FakeFrame, at: { frameIndex: number; t: number }) => {
        const since = Math.max(0, at.t - snapT)
        const result: DetectorFrame = {
          frameIndex: at.frameIndex,
          t: at.t,
          width: 1280,
          height: 720,
          detections: [...paths.values()].map((p) => boxAt(p(since))),
        }
        return { result }
      },
    }
    const frames = await detectFrames({ frames: framesFrom(times, made), detector, snapT })
    const result = track(H, seeds, frames, { snapT, modes: LINEMEN_ON_TEMPLATE })
    expect(result.players).toHaveLength(22)

    // Overlay dots follow each player along the clip.
    const at2 = trackMarkers(result, snapT + 1)
    const wr = at2.find((m) => m.id === 'o:x')
    if (wr)
      expect(Math.abs(wr.at.x - (seeds.find((s) => s.id === 'o:x')!.at.x + 5))).toBeLessThan(1)

    const play = tracksToSource(result, { snap, side: 'offense', name: 'Play 12' })
    expect(play.source.players).toHaveLength(11)
    expect(play.look.players).toHaveLength(11)
    const chart = compileChart(play.source, play.look)
    expect(chart.errors).toEqual([])
    expect(chart.issues).toEqual([])
    expect(chart.play).not.toBeNull()

    const state = createEditorState({ ...play, confidence: play.confidence })
    expect(state.confidence).not.toBeNull()
    // The corners press 1 yard off the outside receivers, so those four are close enough at the
    // snap to be worth a look; nobody else is.
    const weak = weakPoints(state).map((w) => w.ref.slot)
    expect(new Set(weak)).toEqual(new Set(['x', 'z', 'cb_strong', 'cb_weak']))

    // What gets saved comes back the same.
    const json = clipTracksJson({ angle: 'Wide', snap }, encodeTracks(result))
    const row = readClipTracks({
      clip_id: 'c1',
      homography: H.slice(),
      tracks: json,
      updated_at: 'now',
    })!
    expect(row.chart).toEqual({ angle: 'Wide', snap })
    expect(decodeTracks(row.tracks!).players).toHaveLength(22)
  })
})

describe('clip_tracks rows', () => {
  it('reads a calibrated clip with no tracks yet', () => {
    const row = readClipTracks({
      clip_id: 'c1',
      homography: H.slice(),
      tracks: clipTracksJson({ angle: 'Wide', snap: null }, null),
      updated_at: 'now',
    })
    expect(row).toMatchObject({ clipId: 'c1', tracks: null, chart: { angle: 'Wide', snap: null } })
    expect(row!.homography).toHaveLength(9)
  })

  it('ignores rows it cannot read', () => {
    expect(
      readClipTracks({ clip_id: 'c', homography: [1, 2], tracks: {}, updated_at: '' }),
    ).toBeNull()
    expect(
      readClipTracks({ clip_id: 'c', homography: H.slice(), tracks: [], updated_at: '' }),
    ).toBeNull()
  })
})
