/**
 * What the chart page reads and writes: a Hudl export game's clips with their breakdown
 * fields and file names, the snap time on a clip, and the play charted from it. Only
 * metadata; the video stays on the coach's computer.
 */
import type { ChartClip } from '../chart/chartClips'
import { supabase } from './supabase'

function client() {
  if (supabase == null) throw new Error('supabase is not configured')
  return supabase
}

/** Clip ids per file lookup; they go in the URL. */
const LOOKUP = 100

export interface ChartGame {
  id: string
  title: string
  opponent: string | null
  gameDate: string | null
  clips: ChartClip[]
}

const CLIP_COLUMNS =
  'id, play_number, side, quarter, down, distance, hash, yard_line, personnel, formation, result, gain_loss, start_ms, end_ms, snap_ms, play_id'

/** A game from a Hudl export and its clips by play number, with each clip's files. */
export async function loadChartGame(filmId: string): Promise<ChartGame> {
  const db = client()
  const { data: film, error } = await db
    .from('film')
    .select('id, title, opponent, game_date, source')
    .eq('id', filmId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (film == null) throw new Error('That game is not on your team.')
  if (film.source !== 'hudl_export') {
    throw new Error('That game was uploaded, not imported from a Hudl export.')
  }
  const { data: rows, error: clipError } = await db
    .from('film_clips')
    .select(CLIP_COLUMNS)
    .eq('film_id', filmId)
    .order('play_number', { ascending: true })
  if (clipError) throw new Error(clipError.message)
  const clips: ChartClip[] = (rows ?? []).map((r) => ({
    id: r.id,
    playNumber: r.play_number,
    side: r.side,
    quarter: r.quarter,
    down: r.down,
    distance: r.distance,
    hash: r.hash,
    yardLine: r.yard_line,
    personnel: r.personnel,
    formation: r.formation,
    result: r.result,
    gainLoss: r.gain_loss,
    startMs: r.start_ms,
    endMs: r.end_ms,
    snapMs: r.snap_ms,
    playId: r.play_id,
    files: [],
  }))
  const byId = new Map(clips.map((c) => [c.id, c]))
  const ids = [...byId.keys()]
  for (let i = 0; i < ids.length; i += LOOKUP) {
    const { data: files, error: fileError } = await db
      .from('film_clip_files')
      .select('clip_id, angle, file_name, size_bytes')
      .in('clip_id', ids.slice(i, i + LOOKUP))
    if (fileError) throw new Error(fileError.message)
    for (const f of files ?? []) {
      byId.get(f.clip_id)?.files.push({ angle: f.angle, fileName: f.file_name, size: f.size_bytes })
    }
  }
  return {
    id: film.id,
    title: film.title,
    opponent: film.opponent,
    gameDate: film.game_date,
    clips,
  }
}

/** Records (or clears) the snap time on a clip, in ms inside the clip. */
export async function setClipSnap(clipId: string, snapMs: number | null): Promise<void> {
  const { data, error } = await client()
    .from('film_clips')
    .update({ snap_ms: snapMs })
    .eq('id', clipId)
    .select('id')
  if (error) throw new Error(error.message)
  if ((data ?? []).length === 0) throw new Error('Only coaches can set the snap.')
}

/** Links the clip to the play charted from it. */
export async function linkClipPlay(clipId: string, playId: string | null): Promise<void> {
  const { data, error } = await client()
    .from('film_clips')
    .update({ play_id: playId })
    .eq('id', clipId)
    .select('id')
  if (error) throw new Error(error.message)
  if ((data ?? []).length === 0) throw new Error('Only coaches can link a play to a clip.')
}
