import { COVERAGES, type Coverage } from '../read/coverages'
import { supabase } from './supabase'

/** The coach's answer for one coverage: who gets the ball, and why. */
export interface ReadKey {
  coverage: Coverage
  throwTo: string
  note: string
}

function client() {
  if (supabase == null) throw new Error('supabase is not configured')
  return supabase
}

function asCoverage(value: string): Coverage | null {
  return (COVERAGES as readonly string[]).includes(value) ? (value as Coverage) : null
}

export async function listReadKeys(playId: string): Promise<ReadKey[]> {
  const { data, error } = await client()
    .from('play_read_keys')
    .select('coverage, throw_to, note')
    .eq('play_id', playId)
  if (error) throw new Error(error.message)
  const keys: ReadKey[] = []
  for (const row of data ?? []) {
    const coverage = asCoverage(row.coverage)
    if (coverage != null) keys.push({ coverage, throwTo: row.throw_to, note: row.note ?? '' })
  }
  return keys
}

function saveError(error: { code?: string; message: string }): Error {
  if (error.code === '42501' || error.code === '23505') {
    return new Error('Only the head coach or the offensive coordinator can set the read.')
  }
  return new Error(error.message)
}

/**
 * Sets the read for one coverage; an empty receiver clears it. Update first, then insert:
 * the table grants UPDATE on throw_to and note only. The database stamps the team.
 */
export async function saveReadKey(input: {
  teamId: string
  playId: string
  coverage: Coverage
  throwTo: string
  note: string
}): Promise<'saved' | 'deleted'> {
  const db = client()
  const note = input.note.trim().slice(0, 280)
  if (input.throwTo === '') {
    const { error } = await db
      .from('play_read_keys')
      .delete()
      .eq('play_id', input.playId)
      .eq('coverage', input.coverage)
    if (error) throw saveError(error)
    return 'deleted'
  }
  const { data, error } = await db
    .from('play_read_keys')
    .update({ throw_to: input.throwTo, note: note === '' ? null : note })
    .eq('play_id', input.playId)
    .eq('coverage', input.coverage)
    .select('coverage')
  if (error) throw saveError(error)
  if (data != null && data.length > 0) return 'saved'
  const { error: insertError } = await db.from('play_read_keys').insert({
    play_id: input.playId,
    coverage: input.coverage,
    throw_to: input.throwTo,
    note: note === '' ? null : note,
    team_id: input.teamId,
  })
  if (insertError) throw saveError(insertError)
  return 'saved'
}
