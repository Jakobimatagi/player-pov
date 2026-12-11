/** The five coverages the game plays, with what a QB should know about each. */

export type Coverage = 'cover0' | 'cover1' | 'cover2' | 'cover3' | 'cover4'

export const COVERAGES: readonly Coverage[] = ['cover0', 'cover1', 'cover2', 'cover3', 'cover4']

/** What the safeties show before the snap. */
export type Shell = 'two-high' | 'one-high' | 'zero'

export interface CoverageInfo {
  id: Coverage
  name: string
  short: string
  /** How many deep defenders it plays after the snap. */
  deep: number
  /** Man or zone underneath. */
  family: 'man' | 'zone'
  /** The shell it usually shows. */
  shell: Shell
  /** One line on what it is. */
  what: string
  /** One line on where to go with the ball. */
  beat: string
}

export const COVERAGE_INFO: Record<Coverage, CoverageInfo> = {
  cover0: {
    id: 'cover0',
    name: 'Cover 0',
    short: 'C0',
    deep: 0,
    family: 'man',
    shell: 'zero',
    what: 'Man across the board with nobody deep, and six coming after the QB.',
    beat: 'Get it out fast to the first receiver who wins: slants, quick outs, the hot route.',
  },
  cover1: {
    id: 'cover1',
    name: 'Cover 1',
    short: 'C1',
    deep: 1,
    family: 'man',
    shell: 'one-high',
    what: 'Man underneath with one free safety in the deep middle.',
    beat: 'Find the receiver who wins his matchup on a break or a crosser. Stay away from the deep middle.',
  },
  cover2: {
    id: 'cover2',
    name: 'Cover 2',
    short: 'C2',
    deep: 2,
    family: 'zone',
    shell: 'two-high',
    what: 'Two safeties split the deep field in halves and the corners sit in the flats.',
    beat: 'Throw the hole between the corner and the safety on the sideline, or split the safeties up the seam.',
  },
  cover3: {
    id: 'cover3',
    name: 'Cover 3',
    short: 'C3',
    deep: 3,
    family: 'zone',
    shell: 'one-high',
    what: 'Three deep (two corners and a middle safety) with four underneath.',
    beat: 'The corners bail, so hitches, curls and flats are open. The seams stretch the middle safety.',
  },
  cover4: {
    id: 'cover4',
    name: 'Cover 4',
    short: 'C4',
    deep: 4,
    family: 'zone',
    shell: 'two-high',
    what: 'Four defenders each take a deep quarter, so very little gets over the top.',
    beat: 'Take what is underneath: flats, quick outs and checkdowns under the deep quarters.',
  },
}

export const SHELL_LABEL: Record<Shell, string> = {
  'two-high': 'Two high safeties',
  'one-high': 'One high safety',
  zero: 'No deep safety',
}
