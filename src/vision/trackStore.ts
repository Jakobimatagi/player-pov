/**
 * The compact form of a tracking result stored in `clip_tracks.tracks` (jsonb, at most 64 KB).
 *
 * Tracks are resampled to a fixed rate (10 Hz by default, lower if the play is too long to fit),
 * positions are stored in tenths of a yard and confidence in hundredths, one array per player.
 * Each sample's state is one letter: d detected, p predicted, l lost, t template.
 */

import type { Position } from '../play/types'
import type { IdentityTrack, PointState, TrackPoint, TrackResult } from './track'
import { lostStretches } from './track'

/** Matches the `clip_tracks.tracks` check constraint. */
export const MAX_TRACKS_BYTES = 65536

export interface StoredPlayer {
  id: string
  team: IdentityTrack['team']
  position: Position
  jersey?: number
  mode: IdentityTrack['mode']
  /** Tenths of a yard. */
  x: number[]
  y: number[]
  /** Hundredths, 0–100. */
  c: number[]
  /** One letter per sample. */
  s: string
}

export interface StoredTracks {
  v: 1
  /** Seconds: time of sample 0 (the snap). */
  t0: number
  /** Samples per second. */
  hz: number
  players: StoredPlayer[]
}

const STATE_CODE: Record<PointState, string> = {
  detected: 'd',
  predicted: 'p',
  lost: 'l',
  template: 't',
}
const CODE_STATE: Record<string, PointState> = {
  d: 'detected',
  p: 'predicted',
  l: 'lost',
  t: 'template',
}

export class TracksTooLargeError extends Error {
  constructor(readonly bytes: number) {
    super(`Tracks are ${bytes} bytes even at the lowest rate; the limit is ${MAX_TRACKS_BYTES}.`)
    this.name = 'TracksTooLargeError'
  }
}

/**
 * Byte length of a value as Postgres' `octet_length(value::text)` counts a jsonb: like
 * `JSON.stringify`, plus a space after every comma and colon between values.
 */
export function jsonbBytes(value: unknown): number {
  let spaces = 0
  const walk = (v: unknown) => {
    if (v == null || typeof v !== 'object') return
    if (Array.isArray(v)) {
      spaces += Math.max(0, v.length - 1)
      v.forEach(walk)
      return
    }
    const values = Object.values(v).filter((x) => x !== undefined)
    spaces += values.length + Math.max(0, values.length - 1)
    values.forEach(walk)
  }
  walk(value)
  return new TextEncoder().encode(JSON.stringify(value)).length + spaces
}

export function storedBytes(stored: StoredTracks): number {
  return jsonbBytes(stored)
}

/** The same tracks at half the rate: every other sample. */
export function halveRate(stored: StoredTracks): StoredTracks {
  const even = <T>(list: readonly T[]) => list.filter((_, i) => i % 2 === 0)
  return {
    ...stored,
    hz: stored.hz / 2,
    players: stored.players.map((p) => ({
      ...p,
      x: even(p.x),
      y: even(p.y),
      c: even(p.c),
      s: even([...p.s]).join(''),
    })),
  }
}

/**
 * Encode at `hz` (default 10). If that is over the limit the rate is halved until it fits,
 * down to 1 Hz; past that it throws `TracksTooLargeError`.
 */
export function encodeTracks(result: TrackResult, hz = 10): StoredTracks {
  for (let rate = hz; rate >= 1; rate /= 2) {
    const stored = encodeAt(result, rate)
    if (storedBytes(stored) <= MAX_TRACKS_BYTES) return stored
  }
  throw new TracksTooLargeError(storedBytes(encodeAt(result, 1)))
}

function encodeAt(result: TrackResult, hz: number): StoredTracks {
  const end = Math.max(result.t0, ...result.players.map((p) => p.points.at(-1)?.t ?? result.t0))
  const samples = Math.floor((end - result.t0) * hz + 1e-9) + 1
  return {
    v: 1,
    t0: result.t0,
    hz,
    players: result.players.map((p) => {
      const out: StoredPlayer = {
        id: p.id,
        team: p.team,
        position: p.position,
        ...(p.jersey != null ? { jersey: p.jersey } : {}),
        mode: p.mode,
        x: [],
        y: [],
        c: [],
        s: '',
      }
      if (p.points.length === 0) return out
      let k = 0
      for (let i = 0; i < samples; i++) {
        const t = result.t0 + i / hz
        while (k + 1 < p.points.length && p.points[k + 1]!.t <= t + 1e-9) k++
        // Nearest point in time.
        const next = p.points[k + 1]
        const pt = next && next.t - t < t - p.points[k]!.t ? next : p.points[k]!
        out.x.push(Math.round(pt.x * 10))
        out.y.push(Math.round(pt.y * 10))
        out.c.push(Math.round(pt.conf * 100))
        out.s += STATE_CODE[pt.state]
      }
      return out
    }),
  }
}

/** Back to a `TrackResult`, one point per stored sample. */
export function decodeTracks(stored: StoredTracks): TrackResult {
  return {
    t0: stored.t0,
    players: stored.players.map((p) => {
      const points: TrackPoint[] = p.x.map((x, i) => ({
        t: stored.t0 + i / stored.hz,
        x: x / 10,
        y: (p.y[i] ?? 0) / 10,
        conf: (p.c[i] ?? 0) / 100,
        state: CODE_STATE[p.s[i] ?? 'l'] ?? 'lost',
      }))
      return {
        id: p.id,
        team: p.team,
        position: p.position,
        ...(p.jersey != null ? { jersey: p.jersey } : {}),
        mode: p.mode,
        points,
        lost: lostStretches(points),
      }
    }),
  }
}
