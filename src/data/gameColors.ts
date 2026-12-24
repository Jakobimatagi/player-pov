/**
 * A game's team names and jersey colours, kept with the game (`film.our_team`, `our_color`,
 * `their_color`; the opponent's name is `film.opponent`) so every coach on the staff charts it
 * with the same colours.
 */
import type { GameColors } from '../film/gameColors'
import { supabase } from './supabase'

const HEX = /^#[0-9a-f]{6}$/i

export async function saveGameColorsRemote(filmId: string, colors: GameColors): Promise<void> {
  if (supabase == null) return
  const { error } = await supabase
    .from('film')
    .update({
      our_team: colors.ourName.trim().slice(0, 80) || null,
      our_color: HEX.test(colors.ours) ? colors.ours : null,
      their_color: HEX.test(colors.theirs) ? colors.theirs : null,
    })
    .eq('id', filmId)
  if (error) throw new Error(error.message)
}

export async function loadGameColorsRemote(filmId: string): Promise<GameColors | null> {
  if (supabase == null) return null
  const { data, error } = await supabase
    .from('film')
    .select('our_team, our_color, their_color, opponent')
    .eq('id', filmId)
    .maybeSingle()
  if (error || data == null || data.our_color == null || data.their_color == null) return null
  return {
    ourName: data.our_team ?? '',
    ours: data.our_color,
    theirName: data.opponent ?? '',
    theirs: data.their_color,
  }
}
