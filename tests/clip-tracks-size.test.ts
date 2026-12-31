import { describe, expect, it } from 'vitest'
import { fitClipTracksJson, type ChartMeta } from '../src/data/clipTracks'
import {
  decodeTracks,
  halveRate,
  jsonbBytes,
  MAX_TRACKS_BYTES,
  type StoredTracks,
} from '../src/vision/trackStore'

const chart: ChartMeta = { angle: 'Wide', snap: null }

function tracks(samples: number): StoredTracks {
  return {
    v: 1,
    t0: 0,
    hz: 10,
    players: Array.from({ length: 22 }, (_, i) => ({
      id: `o:${i}`,
      team: 'offense',
      position: 'WR',
      mode: 'track',
      x: Array.from({ length: samples }, () => 512),
      y: Array.from({ length: samples }, () => 266),
      c: Array.from({ length: samples }, () => 87),
      s: 'd'.repeat(samples),
    })),
  }
}

describe('the clip_tracks size limit', () => {
  it('counts bytes the way Postgres prints a jsonb', () => {
    expect(jsonbBytes({ a: [1, 2, 3], b: { c: 'x,y:z' }, d: [], e: {} })).toBe(
      '{"a": [1, 2, 3], "b": {"c": "x,y:z"}, "d": [], "e": {}}'.length,
    )
  })

  it('thins a play whose plain JSON fits but whose stored form does not', () => {
    const big = tracks(210)
    expect(JSON.stringify(big).length).toBeLessThan(MAX_TRACKS_BYTES)
    expect(jsonbBytes(big)).toBeGreaterThan(MAX_TRACKS_BYTES)
    const json = fitClipTracksJson(chart, big) as unknown as { tracks: StoredTracks }
    expect(json.tracks.hz).toBe(5)
    expect(json.tracks.players[0]!.x).toHaveLength(105)
    expect(json.tracks.players[0]!.s).toHaveLength(105)
    expect(jsonbBytes(json)).toBeLessThanOrEqual(MAX_TRACKS_BYTES)
  })

  it('counts the labels too, and keeps them when no tracks can fit', () => {
    const wordy: ChartMeta = {
      ...chart,
      auto: { chart: null, steps: {}, notes: ['n'.repeat(60000)], oursOn: null, corrections: [] },
    }
    expect(fitClipTracksJson(wordy, tracks(210))).toEqual({ chart: wordy })
  })
})

describe('a long play thinned to fit', () => {
  it('decodes at the right times, with the same positions', () => {
    const full: StoredTracks = {
      v: 1,
      t0: 2.8,
      hz: 10,
      players: [
        {
          id: 'o:1',
          team: 'offense',
          position: 'WR',
          mode: 'track',
          x: [0, 1, 2, 3, 4, 5, 6],
          y: [10, 11, 12, 13, 14, 15, 16],
          c: [90, 80, 70, 60, 50, 40, 30],
          s: 'ddpplld',
        },
      ],
    }
    const half = decodeTracks(halveRate(full)).players[0]!.points
    const before = decodeTracks(full).players[0]!.points
    expect(half.map((p) => p.t)).toEqual([2.8, 3.0, 3.2, 3.4].map((t) => expect.closeTo(t, 9)))
    expect(half).toEqual(
      [0, 2, 4, 6].map((i) => before[i]).map((p) => ({ ...p, t: expect.closeTo(p!.t, 9) })),
    )
    expect(halveRate(halveRate(full)).hz).toBe(2.5)
    expect(decodeTracks(halveRate(halveRate(full))).players[0]!.points.map((p) => p.t)).toEqual(
      [2.8, 3.2].map((t) => expect.closeTo(t, 9)),
    )
  })
})
