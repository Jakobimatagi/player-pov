import { describe, expect, it } from 'vitest'
import { fitClipTracksJson, type ChartMeta } from '../src/data/clipTracks'
import { jsonbBytes, MAX_TRACKS_BYTES, type StoredTracks } from '../src/vision/trackStore'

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
