/**
 * The 2D Daily Read: a top-down QB game that stands on its own, with no three.js and no
 * imports from the app's play engine, so it can ship as a light page or its own app.
 *
 * Coordinates are yards. x runs across the field from the offense's left sideline, and d
 * is depth from the line of scrimmage, positive downfield.
 */

export const FIELD_W = 160 / 3
export const CENTER = FIELD_W / 2

export interface Pt {
  x: number
  d: number
}

export const COVERAGES = ['cover0', 'cover1', 'cover2', 'cover3', 'cover4'] as const
export type Coverage = (typeof COVERAGES)[number]

export const COVERAGE_NAME: Record<Coverage, string> = {
  cover0: 'Cover 0',
  cover1: 'Cover 1',
  cover2: 'Cover 2',
  cover3: 'Cover 3',
  cover4: 'Cover 4',
}

/** What each coverage is and where it gives up throws. No dashes: this is player copy. */
export const COVERAGE_LESSON: Record<Coverage, string> = {
  cover0:
    'Cover 0: man on every receiver and nobody deep. Someone comes free, so the ball has to come out fast to the quickest win.',
  cover1:
    'Cover 1: man across with one safety in the middle of the field. Throw to the receiver who wins on his break, away from that safety.',
  cover2:
    'Cover 2: two deep halves and five underneath. It opens on the sideline between the corner and the safety, and over the middle behind the linebackers.',
  cover3:
    'Cover 3: three deep and four underneath. The flats and the windows between the underneath defenders are there before the deep ones close.',
  cover4:
    'Cover 4: four deep and three underneath. The deep defenders sit back, so the short and middle routes are open early.',
}

export type Shell = 'two-high' | 'one-high' | 'zero'

export const SHELL_OF: Record<Coverage, Shell> = {
  cover0: 'zero',
  cover1: 'one-high',
  cover2: 'two-high',
  cover3: 'one-high',
  cover4: 'two-high',
}

export type Protection = 'left' | 'right' | 'max'

export const PROTECTION_NAME: Record<Protection, string> = {
  left: 'Slide left',
  right: 'Slide right',
  max: 'Keep the back in',
}

export type ThrowType = 'bullet' | 'touch'

export function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.d - b.d)
}

export function lerp(a: Pt, b: Pt, u: number): Pt {
  return { x: a.x + (b.x - a.x) * u, d: a.d + (b.d - a.d) * u }
}
