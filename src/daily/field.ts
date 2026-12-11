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

export const COVERAGES = [
  'cover0',
  'cover1',
  'cover2',
  'cover2man',
  'tampa2',
  'cover3',
  'cover4',
  'cover6',
] as const
export type Coverage = (typeof COVERAGES)[number]

export const COVERAGE_NAME: Record<Coverage, string> = {
  cover0: 'Cover 0',
  cover1: 'Cover 1',
  cover2: 'Cover 2',
  cover2man: '2 Man',
  tampa2: 'Tampa 2',
  cover3: 'Cover 3',
  cover4: 'Cover 4',
  cover6: 'Cover 6',
}

/** What each coverage is and where it gives up throws. No dashes: this is player copy. */
export const COVERAGE_LESSON: Record<Coverage, string> = {
  cover0:
    'Man on every receiver, nobody deep, and more rushers than blockers. The ball has to come out fast to the quickest win.',
  cover1:
    'Man across with one free safety in the middle of the field and a robber or extra rusher. Throw to the route that breaks away from its defender, away from that safety.',
  cover2:
    'Two deep halves and five underneath, with the corners squatting in the flats. It opens on the sideline behind the corner and in front of the safety, and over the middle behind the linebackers.',
  cover2man:
    'Man underneath with the defenders trailing, and two safeties over the top. Routes that stop or cross beat the trail; deep balls do not.',
  tampa2:
    'Cover 2 outside, but the middle linebacker runs to the deep middle. The seams close, and the short middle opens underneath.',
  cover3:
    'Three deep and four underneath. The flats and the windows between the underneath defenders are there before the deep ones close.',
  cover4:
    'Four deep and three underneath, with the safeties reading the #2 receivers. The deep defenders sit back, so the short routes outside are open early.',
  cover6:
    'Quarters to the strong side and Cover 2 to the weak side: three deep and four underneath. Read it like Cover 4 to the strength and like Cover 2 away from it.',
}

export type Shell = 'two-high' | 'one-high' | 'zero'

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
