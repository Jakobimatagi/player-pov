import type { FilmSource, FilmStatus } from './database.types'
import { supabase } from './supabase'

/** A game film row, as the app uses it. */
export interface Film {
  id: string
  teamId: string
  folderId: string | null
  title: string
  opponent: string | null
  gameDate: string | null
  /** 'hudl_export' games keep their clips on the coach's computer. */
  source: FilmSource
  durationMs: number | null
  status: FilmStatus
  createdAt: string
}

function client() {
  if (supabase == null) throw new Error('supabase is not configured')
  return supabase
}

const FILM_COLUMNS =
  'id, team_id, folder_id, title, opponent, game_date, source, duration_ms, status, created_at'

function asFilm(row: {
  id: string
  team_id: string
  folder_id: string | null
  title: string
  opponent: string | null
  game_date: string | null
  source: FilmSource
  duration_ms: number | null
  status: FilmStatus
  created_at: string
}): Film {
  return {
    id: row.id,
    teamId: row.team_id,
    folderId: row.folder_id,
    title: row.title,
    opponent: row.opponent,
    gameDate: row.game_date,
    source: row.source,
    durationMs: row.duration_ms,
    status: row.status,
    createdAt: row.created_at,
  }
}

/** Film on the team, newest first. Staff only: players never read film. */
export async function listFilm(teamId: string): Promise<Film[]> {
  const { data, error } = await client()
    .from('film')
    .select(FILM_COLUMNS)
    .eq('team_id', teamId)
    .order('created_at', { ascending: false })
  if (error) throw new Error(error.message)
  return (data ?? []).map(asFilm)
}

/** Deletes a game and its clips. Nothing is stored, so this is a plain delete. */
export async function deleteFilm(filmId: string): Promise<void> {
  const { error } = await client().from('film').delete().eq('id', filmId)
  if (error) throw new Error(error.message)
}

/** A scout pack week folder film can be filed in. */
export interface PackWeek {
  id: string
  name: string
  opponent: string | null
}

/** Live scout pack weeks on the team, newest first, with the opponent folder's name. */
export async function listPackWeeks(teamId: string): Promise<PackWeek[]> {
  const db = client()
  const { data, error } = await db
    .from('playbooks')
    .select('id, name, parent_id, pack_week')
    .eq('team_id', teamId)
    .is('archived_at', null)
    .not('pack_week', 'is', null)
    .order('pack_week', { ascending: false })
  if (error) throw new Error(error.message)
  const weeks = data ?? []
  const parentIds = [...new Set(weeks.map((w) => w.parent_id).filter((id): id is string => !!id))]
  const names = new Map<string, string>()
  if (parentIds.length > 0) {
    const { data: parents, error: parentError } = await db
      .from('playbooks')
      .select('id, name')
      .in('id', parentIds)
    if (parentError) throw new Error(parentError.message)
    for (const p of parents ?? []) names.set(p.id, p.name)
  }
  return weeks.map((w) => ({
    id: w.id,
    name: w.name,
    opponent: w.parent_id ? (names.get(w.parent_id) ?? null) : null,
  }))
}
