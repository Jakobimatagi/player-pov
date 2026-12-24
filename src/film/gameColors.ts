import type { HashRule } from '../field/fieldConfig'

/**
 * The jersey colours the coach gives when loading a game: our team's and the opponent's. They
 * split the players into the two teams on every play of the game, which tells offense from
 * defense and which side is ours.
 *
 * Kept with the game for the whole staff (`data/gameColors.ts`) and on this computer, which also
 * keeps the hash marks.
 */

export interface GameColors {
  ourName: string
  ours: string
  theirName: string
  theirs: string
  /** Hash marks painted on this field. */
  hashRule?: HashRule
}

const key = (filmId: string) => `scheme-hq:game-colors:${filmId}`

export function saveGameColors(filmId: string, colors: GameColors): void {
  try {
    localStorage.setItem(key(filmId), JSON.stringify(colors))
  } catch {
    // Private mode or storage full: the colours just aren't remembered.
  }
}

export function loadGameColors(filmId: string): GameColors | null {
  try {
    const raw = localStorage.getItem(key(filmId))
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<GameColors>
    if (typeof v.ours !== 'string' || typeof v.theirs !== 'string') return null
    return {
      ourName: v.ourName ?? '',
      ours: v.ours,
      theirName: v.theirName ?? '',
      theirs: v.theirs,
    }
  } catch {
    return null
  }
}
