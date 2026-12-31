/**
 * `clip_tracks`: one row per clip with its calibration (image → field homography) and the
 * tracks of the 22 in the compact format from `vision/trackStore.ts`. Only the result is saved;
 * the video stays on the coach's computer (#97).
 *
 * The jsonb also carries how the clip was charted (`chart`: the angle that was calibrated and
 * the snap spot), so opening the clip again redraws the grid and rebuilds the play.
 */
import type { AutoStep, StepSource } from '../film/autoPlay'
import type { AutoChart, ChartCorrection } from '../vision/autoChart'
import type { AiResponse } from '../film/aiPass'
import type { Mat3 } from '../vision/calibrate'
import type { SnapSpot } from '../vision/seed'
import { halveRate, jsonbBytes, MAX_TRACKS_BYTES, type StoredTracks } from '../vision/trackStore'
import type { Json } from './database.types'
import { supabase } from './supabase'

export interface ChartMeta {
  /** The camera angle the homography belongs to (Wide, End Zone, …). */
  angle: string
  /** Null until the coach has tapped the ball at the snap. */
  snap: SnapSpot | null
  /** What charting the play with no taps found, and the coach's fixes to it. */
  auto?: StoredAuto
}

/** The no-tap run's labels, how each step got done, and the coach's corrections. */
export interface StoredAuto {
  chart: AutoChart | null
  steps: Partial<Record<AutoStep, StepSource>>
  /** The step that stopped the run for a tap, if one did. */
  stoppedAt?: AutoStep
  notes: string[]
  oursOn: 'offense' | 'defense' | null
  corrections: ChartCorrection[]
  /** Clip seconds of the snap the run used. */
  snapT?: number
  /** 0 to 1: how sure the film was of the snap. Under 0.5 the play is flagged to check it. */
  snapConfidence?: number
  /** A kick the alignment looked like, though it was charted anyway. */
  kickGuess?: 'kickoff' | 'punt or field goal' | null
  /** A model's second look at the play, when one ran. Rows saved before it have none. */
  ai?: StoredAi
  /**
   * The line of scrimmage, 0 to 100 from the offense's own goal line, and how the film told
   * the yard lines apart. With `from` null the number is a guess, right only up to 5-yard
   * steps. Rows saved before it have none.
   */
  yard?: { line: number; from: 'goal line' | 'numbers' | 'last play' | null }
}

export interface StoredAi {
  /** The model that answered, as its reader names it. */
  model: string
  /** When it answered, ISO 8601. */
  at: string
  response: AiResponse
}

export interface ClipTracksRow {
  clipId: string
  homography: Mat3
  /** Null when the clip is calibrated but not tracked yet. */
  tracks: StoredTracks | null
  chart: ChartMeta | null
  updatedAt: string
}

interface StoredJson {
  chart?: ChartMeta
  tracks?: StoredTracks
}

function client() {
  if (supabase == null) throw new Error('supabase is not configured')
  return supabase
}

function asMat3(values: readonly number[]): Mat3 | null {
  return values.length === 9 && values.every(Number.isFinite) ? (values.slice() as Mat3) : null
}

/** Pure: the row as stored → what the chart page uses. Null for a row it can't read. */
export function readClipTracks(row: {
  clip_id: string
  homography: number[]
  tracks: Json
  updated_at: string
}): ClipTracksRow | null {
  const H = asMat3(row.homography)
  if (
    H == null ||
    row.tracks == null ||
    typeof row.tracks !== 'object' ||
    Array.isArray(row.tracks)
  )
    return null
  const stored = row.tracks as unknown as StoredJson
  const tracks =
    stored.tracks?.v === 1 && Array.isArray(stored.tracks.players) ? stored.tracks : null
  return {
    clipId: row.clip_id,
    homography: H,
    tracks: tracks && tracks.players.length > 0 ? tracks : null,
    chart: stored.chart ?? null,
    updatedAt: row.updated_at,
  }
}

/** Pure: what goes in `clip_tracks.tracks`. */
export function clipTracksJson(chart: ChartMeta, tracks: StoredTracks | null): Json {
  const out: StoredJson = { chart, ...(tracks ? { tracks } : {}) }
  return out as unknown as Json
}

/**
 * Pure: the same, thinned until the whole value (labels and tracks) is inside the column's size
 * limit. Below 1 Hz the tracks are dropped so the labels still save.
 */
export function fitClipTracksJson(chart: ChartMeta, tracks: StoredTracks | null): Json {
  let fitted = tracks
  while (fitted != null && jsonbBytes(clipTracksJson(chart, fitted)) > MAX_TRACKS_BYTES) {
    fitted = fitted.hz / 2 >= 1 ? halveRate(fitted) : null
  }
  return clipTracksJson(chart, fitted)
}

/** What the play list shows for a clip charted earlier, without loading its tracks. */
export interface SavedChart {
  snapConfidence: number | null
  kickGuess: string | null
}

/** Clip ids per request; they go in the URL. */
const LOOKUP = 100

/** Which of these clips have a saved chart, so a reloaded page shows what was already done. */
export async function loadSavedCharts(
  clipIds: readonly string[],
): Promise<Map<string, SavedChart>> {
  const out = new Map<string, SavedChart>()
  for (let i = 0; i < clipIds.length; i += LOOKUP) {
    const { data, error } = await client()
      .from('clip_tracks')
      .select(
        'clip_id, hz:tracks->tracks->hz, snap_t:tracks->chart->auto->snapT, snap_confidence:tracks->chart->auto->snapConfidence, kick_guess:tracks->chart->auto->>kickGuess',
      )
      .in('clip_id', clipIds.slice(i, i + LOOKUP))
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as unknown as {
      clip_id: string
      hz: number | null
      snap_t: number | null
      snap_confidence: number | null
      kick_guess: string | null
    }[]
    for (const r of rows) {
      // Calibrated by hand but never tracked: not charted yet.
      if (r.hz == null && r.snap_t == null) continue
      out.set(r.clip_id, { snapConfidence: r.snap_confidence, kickGuess: r.kick_guess })
    }
  }
  return out
}

export async function loadClipTracks(clipId: string): Promise<ClipTracksRow | null> {
  const { data, error } = await client()
    .from('clip_tracks')
    .select('clip_id, homography, tracks, updated_at')
    .eq('clip_id', clipId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data ? readClipTracks(data) : null
}

/** Saves (or replaces) a clip's calibration and tracks. Coaches only, enforced by RLS. */
export async function saveClipTracks(input: {
  clipId: string
  teamId: string
  homography: Mat3
  chart: ChartMeta
  tracks: StoredTracks | null
}): Promise<void> {
  const db = client()
  const row = {
    homography: input.homography.map((v) => Math.fround(v)),
    tracks: fitClipTracksJson(input.chart, input.tracks),
  }
  const { data: updated, error: updateError } = await db
    .from('clip_tracks')
    .update(row)
    .eq('clip_id', input.clipId)
    .select('clip_id')
  if (updateError) throw new Error(updateError.message)
  if ((updated ?? []).length > 0) return
  const { error } = await db
    .from('clip_tracks')
    .insert({ clip_id: input.clipId, team_id: input.teamId, ...row })
  if (error) throw new Error(error.message)
}

/**
 * Adds a model's answer to a clip's saved auto chart, keeping everything else in the row as it
 * is now (a coach's corrections made since the run included). No-op when the row has no auto
 * chart.
 */
export async function saveClipAi(input: {
  clipId: string
  teamId: string
  ai: StoredAi
}): Promise<void> {
  const row = await loadClipTracks(input.clipId)
  const chart = row?.chart
  if (!row || !chart?.auto) return
  await saveClipTracks({
    clipId: input.clipId,
    teamId: input.teamId,
    homography: row.homography,
    chart: { ...chart, auto: { ...chart.auto, ai: input.ai } },
    tracks: row.tracks,
  })
}

/**
 * The coach set the snap on a clip the film already charted: keep the film's snap and the coach's
 * as a correction, a label for tuning the snap finder later. No-op without an auto chart, or when
 * the two are within a frame of each other.
 */
export async function recordSnapCorrection(input: {
  clipId: string
  teamId: string
  coachT: number
}): Promise<void> {
  const row = await loadClipTracks(input.clipId)
  const chart = row?.chart
  const autoT = chart?.auto?.snapT
  if (!row || !chart?.auto || autoT == null || Math.abs(autoT - input.coachT) < 0.05) return
  await saveClipTracks({
    clipId: input.clipId,
    teamId: input.teamId,
    homography: row.homography,
    chart: {
      ...chart,
      auto: {
        ...chart.auto,
        corrections: [
          ...chart.auto.corrections.filter((c) => c.field !== 'snap'),
          { field: 'snap', auto: autoT.toFixed(2), coach: input.coachT.toFixed(2) },
        ],
      },
    },
    tracks: row.tracks,
  })
}
