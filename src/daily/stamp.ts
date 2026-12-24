import type { Grade } from './grade'
import type { Sound } from './fx'

export type StampTone = 'gold' | 'good' | 'bad' | 'neutral'

/** The word that lands on the field when the play is decided, and how loud it is. */
export function stampFor(grade: Grade): { text: string; tone: StampTone; big: boolean } {
  const out = grade.outcome.result
  if (out === 'complete') {
    if (grade.td) return { text: 'Touchdown', tone: 'gold', big: true }
    if (grade.first) return { text: 'First down', tone: 'good', big: true }
    return {
      text: grade.yards > 0 ? `Caught +${grade.yards}` : 'Caught',
      tone: 'good',
      big: false,
    }
  }
  if (out === 'pick') return { text: 'Picked off', tone: 'bad', big: true }
  if (out === 'sack') return { text: 'Sacked', tone: 'bad', big: true }
  if (out === 'breakup') return { text: 'Broken up', tone: 'neutral', big: false }
  if (out === 'tipped') return { text: 'Tipped', tone: 'neutral', big: false }
  return { text: 'Thrown away', tone: 'neutral', big: false }
}

/** The sound for a decided play. */
export function soundFor(grade: Grade): Sound {
  const out = grade.outcome.result
  if (out === 'complete') return grade.td ? 'touchdown' : grade.first ? 'first' : 'catch'
  if (out === 'pick') return 'pick'
  if (out === 'sack') return 'sack'
  if (out === 'away') return 'away'
  return 'incomplete'
}
