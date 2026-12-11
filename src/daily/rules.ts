import type { Coverage, Shell } from './field'
import type { Slot } from './plays'

/**
 * The football rules of the 2D Daily Read, kept as data so they can be read, checked and
 * tested on their own.
 *
 * COVERAGE_RULES says what each defender does in each coverage: which zone it drops to
 * (with its landmark), whom it plays in man, or that it rushes. The engine builds every
 * snap's defense from this table.
 *
 * READ_RULES says, for each pass concept against each coverage, whom the quarterback
 * reads and which throw is right, the way a coach teaches it. The game grades the read
 * from this table, not from whatever happened to work, and tests check that the engine
 * agrees with it.
 *
 * Directions are drawn with the offense's strength to the right: a positive dx is toward
 * the strong side. No dashes anywhere in the player copy.
 */

// ---------------------------------------------------------------- zones and landmarks

export interface Landmark {
  /** What the zone is called on the board. */
  say: string
  /** Yards from the middle of the field toward the strong side. */
  dx: number
  /** Depth of the drop, in yards from the line. */
  d: number
  /** How far the defender works from the landmark to take a receiver in the zone. */
  radius: number
  deep: boolean
  /** Match the vertical of this receiver on that side when it goes past 8 yards. */
  carry?: 2
  /** How far a deep defender works across toward a vertical in the zone, 0 to 1. */
  width?: number
  /** Squeeze down on the route in front instead of keeping depth: flat defenders do. */
  squeeze?: boolean
}

export const LANDMARKS = {
  deepHalfStrong: { say: 'deep half', dx: 12, d: 19, radius: 12, deep: true, width: 0.35 },
  deepHalfWeak: { say: 'deep half', dx: -12, d: 19, radius: 12, deep: true, width: 0.35 },
  deepThirdStrong: { say: 'deep third', dx: 17, d: 17, radius: 9, deep: true, width: 0.85 },
  deepMiddleThird: { say: 'deep middle third', dx: 0, d: 18, radius: 9, deep: true, width: 0.6 },
  deepThirdWeak: { say: 'deep third', dx: -17, d: 17, radius: 9, deep: true, width: 0.85 },
  deepQuarterStrong: { say: 'outside quarter', dx: 17, d: 15, radius: 8, deep: true, width: 0.8 },
  deepQuarterWeak: { say: 'outside quarter', dx: -17, d: 15, radius: 8, deep: true, width: 0.8 },
  innerQuarterStrong: {
    say: 'inside quarter, reading #2',
    dx: 7,
    d: 13,
    radius: 7,
    deep: true,
    carry: 2,
    width: 0.7,
  },
  innerQuarterWeak: {
    say: 'inside quarter, reading #2',
    dx: -7,
    d: 13,
    radius: 7,
    deep: true,
    carry: 2,
    width: 0.7,
  },
  freeMiddle: { say: 'deep middle, free', dx: 0, d: 18, radius: 14, deep: true, width: 0.5 },
  tampaMiddle: {
    say: 'deep middle, running the seam',
    dx: 0,
    d: 16,
    radius: 8,
    deep: true,
    width: 0.9,
  },
  squatFlatStrong: { say: 'flat, squatting', dx: 15, d: 5, radius: 6, deep: false, squeeze: true },
  squatFlatWeak: { say: 'flat, squatting', dx: -15, d: 5, radius: 6, deep: false, squeeze: true },
  curlFlatStrong: { say: 'curl to flat', dx: 13, d: 7, radius: 6, deep: false, squeeze: true },
  curlFlatWeak: { say: 'curl to flat', dx: -13, d: 7, radius: 6, deep: false, squeeze: true },
  apexStrong: { say: 'flat, from the apex', dx: 13, d: 6, radius: 6, deep: false, squeeze: true },
  apexWeak: { say: 'flat, from the apex', dx: -13, d: 6, radius: 6, deep: false, squeeze: true },
  hookCurlStrong: { say: 'hook to curl', dx: 9, d: 10, radius: 6, deep: false },
  hookCurlWeak: { say: 'hook to curl', dx: -9, d: 10, radius: 6, deep: false },
  hookStrong: { say: 'hook', dx: 5, d: 9, radius: 5, deep: false },
  hookWeak: { say: 'hook', dx: -4, d: 9, radius: 5, deep: false },
  middleHook: { say: 'middle hook', dx: 0, d: 10, radius: 5, deep: false },
  hole: { say: 'the hole, as a robber', dx: 0, d: 7, radius: 6, deep: false },
} satisfies Record<string, Landmark>

export type ZoneName = keyof typeof LANDMARKS

// ---------------------------------------------------------------- coverages

/** The seven defenders who can cover. The four linemen always rush. */
export const SPOTS = ['cbStrong', 'cbWeak', 'ss', 'fs', 'sam', 'mike', 'will'] as const
export type Spot = (typeof SPOTS)[number]

/**
 * A defender's job.
 * man #1 and #2 are the receivers on that side, counted from the sideline in.
 * man "rest" takes whoever is left (the #3 receiver, then the back) in that order; a man
 * defender whose back stays in to block sits in the hole instead.
 * "extra" is what a defender does when no receiver is left to cover: rush or rob.
 */
export type Job =
  | { zone: ZoneName }
  | { man: 1 | 2; side: 'strong' | 'weak' }
  | { man: 'rest'; extra: 'rush' | 'robber' }

export interface CoverageRule {
  shell: Shell
  family: 'man' | 'zone'
  /** How many defenders play deep. */
  deep: number
  jobs: Record<Spot, Job>
  /** Corner depth before the snap when not pressed. */
  cornerDepth: number
  /** Whether this coverage brings a fifth rusher on some snaps. */
  canBlitz: boolean
  /** Who comes on that blitz; that zone is left empty. Man coverages blitz whoever is left. */
  blitzer?: { strong: Spot; weak: Spot }
}

const C1: Job = { man: 1, side: 'strong' }
const C1W: Job = { man: 1, side: 'weak' }
const M2: Job = { man: 2, side: 'strong' }
const M2W: Job = { man: 2, side: 'weak' }
const z = (zone: ZoneName): Job => ({ zone })

export const COVERAGE_RULES: Record<Coverage, CoverageRule> = {
  cover0: {
    shell: 'zero',
    family: 'man',
    deep: 0,
    jobs: {
      cbStrong: C1,
      cbWeak: C1W,
      ss: M2,
      will: M2W,
      sam: { man: 'rest', extra: 'rush' },
      mike: { man: 'rest', extra: 'rush' },
      fs: { man: 'rest', extra: 'rush' },
    },
    cornerDepth: 6,
    canBlitz: true,
  },
  cover1: {
    shell: 'one-high',
    family: 'man',
    deep: 1,
    jobs: {
      cbStrong: C1,
      cbWeak: C1W,
      ss: M2,
      will: M2W,
      sam: { man: 'rest', extra: 'robber' },
      mike: { man: 'rest', extra: 'robber' },
      fs: z('freeMiddle'),
    },
    cornerDepth: 6,
    canBlitz: true,
  },
  cover2: {
    shell: 'two-high',
    family: 'zone',
    deep: 2,
    jobs: {
      cbStrong: z('squatFlatStrong'),
      cbWeak: z('squatFlatWeak'),
      ss: z('deepHalfStrong'),
      fs: z('deepHalfWeak'),
      sam: z('hookCurlStrong'),
      mike: z('middleHook'),
      will: z('hookCurlWeak'),
    },
    cornerDepth: 5,
    canBlitz: true,
    blitzer: { strong: 'sam', weak: 'will' },
  },
  cover2man: {
    shell: 'two-high',
    family: 'man',
    deep: 2,
    jobs: {
      cbStrong: C1,
      cbWeak: C1W,
      sam: M2,
      will: M2W,
      mike: { man: 'rest', extra: 'robber' },
      ss: z('deepHalfStrong'),
      fs: z('deepHalfWeak'),
    },
    cornerDepth: 6,
    canBlitz: false,
  },
  tampa2: {
    shell: 'two-high',
    family: 'zone',
    deep: 3,
    jobs: {
      cbStrong: z('squatFlatStrong'),
      cbWeak: z('squatFlatWeak'),
      ss: z('deepHalfStrong'),
      fs: z('deepHalfWeak'),
      sam: z('hookCurlStrong'),
      mike: z('tampaMiddle'),
      will: z('hookCurlWeak'),
    },
    cornerDepth: 5,
    canBlitz: false,
  },
  cover3: {
    shell: 'one-high',
    family: 'zone',
    deep: 3,
    jobs: {
      cbStrong: z('deepThirdStrong'),
      cbWeak: z('deepThirdWeak'),
      fs: z('deepMiddleThird'),
      ss: z('curlFlatStrong'),
      sam: z('hookStrong'),
      mike: z('hookWeak'),
      will: z('curlFlatWeak'),
    },
    cornerDepth: 7,
    canBlitz: true,
    blitzer: { strong: 'sam', weak: 'will' },
  },
  cover4: {
    shell: 'two-high',
    family: 'zone',
    deep: 4,
    jobs: {
      cbStrong: z('deepQuarterStrong'),
      cbWeak: z('deepQuarterWeak'),
      ss: z('innerQuarterStrong'),
      fs: z('innerQuarterWeak'),
      sam: z('apexStrong'),
      mike: z('middleHook'),
      will: z('apexWeak'),
    },
    cornerDepth: 7,
    canBlitz: true,
    blitzer: { strong: 'sam', weak: 'will' },
  },
  cover6: {
    shell: 'two-high',
    family: 'zone',
    deep: 3,
    jobs: {
      cbStrong: z('deepQuarterStrong'),
      ss: z('innerQuarterStrong'),
      sam: z('apexStrong'),
      cbWeak: z('squatFlatWeak'),
      fs: z('deepHalfWeak'),
      mike: z('middleHook'),
      will: z('hookCurlWeak'),
    },
    cornerDepth: 6,
    canBlitz: true,
    blitzer: { strong: 'sam', weak: 'will' },
  },
}

// ---------------------------------------------------------------- reads

export interface ReadRule {
  /** The defender or the picture the quarterback reads. */
  key: string
  /** The right throws, best first. Any of them counts as the right read. */
  throw: readonly Slot[]
  /** Why, in one sentence a player can learn from. */
  why: string
  /**
   * The right throws when the play is flipped, for a coverage that plays its two sides
   * differently. Cover 6 is quarters to the strength and Cover 2 away from it, and a
   * 2x2 set has its strength on the right either way, so flipping the play swaps which
   * routes face which half.
   */
  mirror?: readonly Slot[]
}

export interface ConceptReads {
  /**
   * When the protection leaves a rusher free, the ball has to come out now: these are
   * the quick throws that beat the blitz, best first.
   */
  hot: readonly Slot[]
  vs: Record<Coverage, ReadRule>
}

export const READ_RULES: Record<string, ConceptReads> = {
  smash: {
    hot: ['X', 'Z', 'RB'],
    vs: {
      cover0: {
        key: 'nobody deep and a free rusher',
        throw: ['X', 'Z'],
        why: 'No help over the top and pressure coming: take the hitch right now against the off corner.',
      },
      cover1: {
        key: 'the man on the slot',
        throw: ['H', 'Y'],
        why: 'The slot defender plays inside to the free safety, so the corner route breaks away from that defender toward the sideline.',
      },
      cover2: {
        key: 'the corner',
        throw: ['H', 'Y'],
        why: 'The corner squats on the hitch, so the corner route lands over the corner before the half safety gets out there.',
      },
      cover2man: {
        key: 'trail technique under, safeties over',
        throw: ['X', 'Z'],
        why: 'Trailing defenders chase from behind and the safeties sit on the corner route, so the hitch stops in front of them.',
      },
      tampa2: {
        key: 'the corner',
        throw: ['H', 'Y'],
        why: 'Same as Cover 2 outside: the corner sits on the hitch, so throw the corner route behind the corner.',
      },
      cover3: {
        key: 'the corner',
        throw: ['X', 'Z'],
        why: 'The corner bails to the deep third, so the hitch is open underneath.',
      },
      cover4: {
        key: 'the corner',
        throw: ['X', 'Z'],
        why: 'The corner sinks into a deep quarter and the safety carries the corner route, so the hitch is open.',
      },
      cover6: {
        key: 'the corner on each side',
        throw: ['Z', 'H'],
        mirror: ['X', 'Y'],
        why: 'Quarters to the strength: that corner sinks, so the hitch is open. Cover 2 away from it: that corner squats, so the corner route lands behind the corner.',
      },
    },
  },
  stick: {
    hot: ['Y', 'H', 'X'],
    vs: {
      cover0: {
        key: 'nobody deep and a free rusher',
        throw: ['Y', 'X'],
        why: 'Pressure is coming free, so throw the flat or the backside slant before the rusher gets there.',
      },
      cover1: {
        key: 'the man on the flat',
        throw: ['Y', 'X'],
        why: 'A linebacker in man cannot run with the flat, and the backside slant wins inside, away from the free safety.',
      },
      cover2: {
        key: 'the corner',
        throw: ['H'],
        why: 'The corner squats on the flat, so the stick sits down in the window between the corner and the hook defender.',
      },
      cover2man: {
        key: 'the man on the flat',
        throw: ['Y', 'H'],
        why: 'Man underneath with no flat help: the flat runs away from the linebacker, and the stick turns back on a trailing defender.',
      },
      tampa2: {
        key: 'the corner',
        throw: ['H'],
        why: 'The corner takes the flat, so the stick settles in the window in front of the hook defender.',
      },
      cover3: {
        key: 'the curl to flat defender',
        throw: ['H', 'Y'],
        why: 'One defender for two routes: if that defender widens with the flat, throw the stick; if the defender sits on the stick, throw the flat.',
      },
      cover4: {
        key: 'the apex defender',
        throw: ['Y', 'H'],
        why: 'The apex defender starts inside and the corner is deep, so the flat is open early; the stick is next if that defender widens.',
      },
      cover6: {
        key: 'the apex defender',
        throw: ['Y', 'H'],
        why: 'Trips side is the quarters side: the apex defender starts inside and the corner is deep, so the flat is open early, then the stick.',
      },
    },
  },
  flood: {
    hot: ['H', 'RB'],
    vs: {
      cover0: {
        key: 'nobody deep and a free rusher',
        throw: ['H', 'X'],
        why: 'Pressure is coming free, so throw the flat now, or the post with no safety in the middle.',
      },
      cover1: {
        key: 'the man on #2',
        throw: ['Y', 'H'],
        why: 'The deep out breaks away from inside leverage, and the flat outruns a linebacker in man.',
      },
      cover2: {
        key: 'the corner',
        throw: ['Y'],
        why: 'The corner squats on the flat, so the deep out sits behind the corner and under the half safety.',
      },
      cover2man: {
        key: 'the man on the flat',
        throw: ['H'],
        why: 'The safeties sit on top of the deep out, so take the flat against the linebacker in man.',
      },
      tampa2: {
        key: 'the corner',
        throw: ['Y'],
        why: 'Same as Cover 2 outside: the corner sits on the flat, so the deep out is behind the corner.',
      },
      cover3: {
        key: 'the curl to flat defender',
        throw: ['Y', 'H'],
        why: 'The go route takes the corner deep and the flat holds the curl to flat defender, so the deep out is open; if that defender sinks, throw the flat.',
      },
      cover4: {
        key: 'the apex defender',
        throw: ['H'],
        why: 'The safety drives on the deep out from the inside quarter, so the flat is the throw underneath.',
      },
      cover6: {
        key: 'the apex defender',
        throw: ['H'],
        why: 'The trips side plays quarters, so the safety drives on the deep out; the flat is the throw underneath.',
      },
    },
  },
  drive: {
    hot: ['H', 'RB'],
    vs: {
      cover0: {
        key: 'nobody deep and a free rusher',
        throw: ['H'],
        why: 'The shallow cross runs away from the man on it, and it is the first route open against the blitz.',
      },
      cover1: {
        key: 'the man on the crossers',
        throw: ['H', 'Y'],
        why: 'Crossing routes beat man: the shallow and the dig run away from the defenders chasing them.',
      },
      cover2: {
        key: 'the middle hook defender',
        throw: ['Y', 'H'],
        why: 'Read the middle linebacker: if the linebacker jumps the shallow, throw the dig behind; if the linebacker sinks, throw the shallow.',
      },
      cover2man: {
        key: 'the man on the shallow',
        throw: ['H'],
        why: 'The shallow cross runs away from a trailing defender, and the safeties cannot help that low.',
      },
      tampa2: {
        key: 'the middle linebacker',
        throw: ['H'],
        why: 'The middle linebacker runs to the deep middle, so the shallow cross is open underneath.',
      },
      cover3: {
        key: 'the hook defenders',
        throw: ['Y', 'H'],
        why: 'The dig sits behind the hook defenders and in front of the deep middle safety; if a hook defender sinks, hit the shallow.',
      },
      cover4: {
        key: 'the inside quarter safety',
        throw: ['H', 'X'],
        why: 'The safety jumps the dig from the inside quarter, so throw the shallow underneath or the curl outside.',
      },
      cover6: {
        key: 'the middle hook defender',
        throw: ['H', 'X'],
        why: 'The quarters safety jumps the dig, so throw the shallow under the middle hook defender, or the curl behind the corner on the Cover 2 side.',
      },
    },
  },
  verts: {
    hot: ['H', 'Y', 'RB'],
    vs: {
      cover0: {
        key: 'nobody deep and a free rusher',
        throw: ['H', 'Y'],
        why: 'Nobody is deep and a rusher is free, so throw the seam early against the man on it.',
      },
      cover1: {
        key: 'the free safety',
        throw: ['Y', 'H'],
        why: 'A safety and a linebacker in man have to run with the seams, so throw the seam away from the free safety.',
      },
      cover2: {
        key: 'the two safeties',
        throw: ['H', 'Y'],
        why: 'Two seams split two safeties: throw the seam between them before they can close.',
      },
      cover2man: {
        key: 'the two safeties',
        throw: ['RB', 'H', 'Y'],
        why: 'Every vertical has a man under and a safety over, so check it down; a seam only if the safety widens.',
      },
      tampa2: {
        key: 'the middle linebacker',
        throw: ['X', 'Z'],
        why: 'The middle linebacker runs with the seams, so throw the go route on the outside, between the squatting corner and the half safety.',
      },
      cover3: {
        key: 'the deep middle safety',
        throw: ['H', 'Y'],
        why: 'Four verticals against three deep: throw the seam away from the middle safety.',
      },
      cover4: {
        key: 'four deep defenders',
        throw: ['RB', 'H', 'Y'],
        why: 'Four deep match four verticals, so the back is open underneath; take the check down.',
      },
      cover6: {
        key: 'the half field safety',
        throw: ['H'],
        mirror: ['Y'],
        why: 'The Cover 2 side has one safety for two verticals, so throw the seam on that side, away from the quarters safeties.',
      },
    },
  },
  'curl-flat': {
    hot: ['H', 'Y', 'RB'],
    vs: {
      cover0: {
        key: 'nobody deep and a free rusher',
        throw: ['H', 'Y'],
        why: 'Pressure is coming free, so throw the flat right away against the man on it.',
      },
      cover1: {
        key: 'the man on the flat',
        throw: ['H', 'Y'],
        why: 'The flat outruns the linebacker or safety in man on it.',
      },
      cover2: {
        key: 'the corner',
        throw: ['X', 'Z'],
        why: 'The corner squats on the flat, so the curl sits open behind the corner and outside the hook defender.',
      },
      cover2man: {
        key: 'trail technique under',
        throw: ['X', 'Z'],
        why: 'The curl stops on a defender trailing from behind, and the safety over the top cannot come down in time.',
      },
      tampa2: {
        key: 'the corner',
        throw: ['X', 'Z'],
        why: 'The corner squats on the flat, so the curl is open behind the corner.',
      },
      cover3: {
        key: 'the curl to flat defender',
        throw: ['H', 'Y', 'X', 'Z'],
        why: 'One defender for two routes: if that defender widens to the flat, throw the curl; if the defender sinks under the curl, throw the flat.',
      },
      cover4: {
        key: 'the corner and apex defender',
        throw: ['H', 'Y'],
        why: 'The corner sits on the curl from a deep quarter, so the flat is open.',
      },
      cover6: {
        key: 'the corner on each side',
        throw: ['Y', 'X'],
        mirror: ['H', 'Z'],
        why: 'To the quarters side the corner sits deep on the curl, so the flat is open; to the Cover 2 side the corner squats on the flat, so the curl is open.',
      },
    },
  },
  'slant-flat': {
    hot: ['X', 'Z', 'H', 'Y'],
    vs: {
      cover0: {
        key: 'nobody deep and a free rusher',
        throw: ['X', 'Z'],
        why: 'The slant wins inside on the first step and gets out before the rusher.',
      },
      cover1: {
        key: 'the man on #1',
        throw: ['X', 'Z'],
        why: 'The slant breaks away from outside leverage and in front of the free safety.',
      },
      cover2: {
        key: 'the corner',
        throw: ['X', 'Z'],
        why: 'The corner squats on the flat, so the slant gets in behind the corner before the hook defender widens.',
      },
      cover2man: {
        key: 'the man on the flat',
        throw: ['H', 'Y'],
        why: 'The flat runs away from a linebacker in man, and there is no flat help.',
      },
      tampa2: {
        key: 'the corner',
        throw: ['X', 'Z'],
        why: 'The corner takes the flat, so the slant is open behind the corner.',
      },
      cover3: {
        key: 'the curl to flat defender',
        throw: ['X', 'Z', 'H', 'Y'],
        why: 'If the curl to flat defender widens with the flat, throw the slant behind; if the defender hangs inside, throw the flat.',
      },
      cover4: {
        key: 'the apex defender',
        throw: ['X', 'Z'],
        why: 'The corner is deep and the apex defender widens to the flat, so the slant is open underneath.',
      },
      cover6: {
        key: 'the corner',
        throw: ['X', 'Z'],
        why: 'One corner sinks to a deep quarter and the other squats on the flat, and either way the slant gets in behind the flat defender.',
      },
    },
  },
  mesh: {
    hot: ['H', 'Y', 'RB'],
    vs: {
      cover0: {
        key: 'nobody deep and a free rusher',
        throw: ['H', 'Y'],
        why: 'The two crossers rub past each other and run away from the men on them, and the ball has to come out now.',
      },
      cover1: {
        key: 'the men on the crossers',
        throw: ['H', 'Y'],
        why: 'The crossers pick off the defenders chasing them in man, so throw the one coming open away from the free safety.',
      },
      cover2: {
        key: 'the corner',
        throw: ['Z', 'Y'],
        why: 'The corner squats on the swing, so the corner route lands behind the corner; if the half safety widens with it, the mesh cross sits under the hook defenders.',
      },
      cover2man: {
        key: 'trail technique under',
        throw: ['H', 'Y'],
        why: 'Crossers beat defenders trailing from behind, and the safeties are too deep to help on them.',
      },
      tampa2: {
        key: 'the middle linebacker',
        throw: ['Y', 'H'],
        why: 'The middle linebacker runs to the deep middle, so the crossers have the short middle to themselves.',
      },
      cover3: {
        key: 'the hook defenders',
        throw: ['Y', 'H'],
        why: 'Four underneath have to pass the crossers along, so the cross settles in the window between the hook defenders.',
      },
      cover4: {
        key: 'the hook defenders',
        throw: ['H', 'Y'],
        why: 'Four deep sit back and only three play underneath, so a crosser is open under the hook defenders.',
      },
      cover6: {
        key: 'the hook defenders',
        throw: ['Y', 'H'],
        why: 'Three underneath defenders and two crossers through the middle: throw the one past the hook defender.',
      },
    },
  },
  dagger: {
    hot: ['H', 'X', 'RB'],
    vs: {
      cover0: {
        key: 'nobody deep and a free rusher',
        throw: ['H', 'X'],
        why: 'Pressure is coming free, so throw the flat or the hitch before the rusher gets there.',
      },
      cover1: {
        key: 'the man on #2',
        throw: ['Y', 'Z'],
        why: 'The seam runs past a safety or linebacker in man, and the dig breaks inside, away from the outside leverage of the corner.',
      },
      cover2: {
        key: 'the hook defenders',
        throw: ['Z'],
        why: 'The seam pulls the middle hook defender deep, so the dig settles behind the hook to curl defender and in front of the half safety.',
      },
      cover2man: {
        key: 'the man on the flat',
        throw: ['H', 'X'],
        why: 'Safeties sit on top of the seam and the dig, so take the flat against a linebacker in man or the hitch against a trailing corner.',
      },
      tampa2: {
        key: 'the middle linebacker',
        throw: ['Z'],
        why: 'The middle linebacker carries the seam to the deep middle, so the dig opens behind the hook defenders.',
      },
      cover3: {
        key: 'the hook defenders',
        throw: ['Z', 'Y'],
        why: 'The seam holds the deep middle safety and the dig sits in the hole behind the hook defenders; if the safety jumps the dig, the seam is open.',
      },
      cover4: {
        key: 'the corner',
        throw: ['X', 'H'],
        why: 'The inside quarter safety carries the seam and the corner caps the dig, so take the hitch or the flat on the backside.',
      },
      cover6: {
        key: 'which side plays Cover 2',
        throw: ['X', 'H'],
        mirror: ['Z'],
        why: 'Dagger beats the Cover 2 side, where the dig sits behind the hook to curl defender; against the quarters side the seam is carried and the dig is capped, so work the hitch and flat away from it.',
      },
    },
  },
  snag: {
    hot: ['H', 'Z', 'X'],
    vs: {
      cover0: {
        key: 'nobody deep and a free rusher',
        throw: ['H', 'X'],
        why: 'Pressure is coming free, so throw the flat or the backside slant right now.',
      },
      cover1: {
        key: 'the man on the flat',
        throw: ['H', 'Z'],
        why: 'The bunch makes defenders in man sort through traffic: the flat runs away from the linebacker and the snag turns back on the corner.',
      },
      cover2: {
        key: 'the corner',
        throw: ['Z'],
        why: 'The corner squats on the flat and the half safety sits over the corner route, so the snag settles in the window inside the corner.',
      },
      cover2man: {
        key: 'the man on the flat',
        throw: ['H', 'Z'],
        why: 'There is no flat help in 2 Man, so the flat outruns the linebacker, and the snag sits down on a trailing defender.',
      },
      tampa2: {
        key: 'the corner',
        throw: ['Z'],
        why: 'Same as Cover 2 outside: the corner squats on the flat, so the snag sits inside the corner and under the safety.',
      },
      cover3: {
        key: 'the curl to flat defender',
        throw: ['H', 'Z'],
        why: 'One defender for the snag and the flat: if that defender widens with the flat, throw the snag; if the defender sits on the snag, throw the flat.',
      },
      cover4: {
        key: 'the apex defender',
        throw: ['H'],
        why: 'The corner is deep and the apex defender starts inside, so the flat is open early; the snag runs into the apex defender and the safety.',
      },
      cover6: {
        key: 'the apex defender',
        throw: ['H'],
        why: 'The bunch side plays quarters, so read it like Cover 4: the corner is deep and the flat is open early.',
      },
    },
  },
  'hitch-seam': {
    hot: ['X', 'Z', 'RB'],
    vs: {
      cover0: {
        key: 'nobody deep and a free rusher',
        throw: ['X', 'Z'],
        why: 'No help over the top and pressure coming: take the hitch now against the off corner.',
      },
      cover1: {
        key: 'the free safety',
        throw: ['X', 'Z'],
        why: 'The seams run at the free safety, so throw the hitch, which stops in front of a corner playing off.',
      },
      cover2: {
        key: 'the corners',
        throw: ['X', 'Z'],
        why: 'With no outside vertical, the half safeties sit on the seams, so throw the hitch on time before the squatting corner gets to it.',
      },
      cover2man: {
        key: 'trail technique under',
        throw: ['X', 'Z'],
        why: 'Trailing defenders chase from behind and the safeties sit on the seams, so the hitch stops in front of them.',
      },
      tampa2: {
        key: 'the middle linebacker',
        throw: ['X', 'Z'],
        why: 'The middle linebacker runs with a seam and the safeties take the rest, so throw the hitch on time.',
      },
      cover3: {
        key: 'the corner',
        throw: ['X', 'Z'],
        why: 'The corners bail to deep thirds, so the hitch is open underneath; the seams hold the deep middle safety.',
      },
      cover4: {
        key: 'the corner',
        throw: ['X', 'Z'],
        why: 'The safeties carry the seams and the corners sink to deep quarters, so the hitch is open.',
      },
      cover6: {
        key: 'the corner',
        throw: ['X', 'Z'],
        why: 'The safeties sit on the seams on both sides, so the hitch is the throw, on time before the Cover 2 side corner squats.',
      },
    },
  },
  levels: {
    hot: ['Y', 'X', 'RB'],
    vs: {
      cover0: {
        key: 'nobody deep and a free rusher',
        throw: ['X', 'Y'],
        why: 'Pressure is coming free, so throw the backside hitch or the in, the first routes to break.',
      },
      cover1: {
        key: 'the man on #2',
        throw: ['Y', 'Z'],
        why: 'The in and the dig break inside, away from defenders playing outside leverage in man.',
      },
      cover2: {
        key: 'the hook to curl defender',
        throw: ['Z', 'Y'],
        why: 'The seam holds the middle hook defender; if the hook to curl defender jumps the in, throw the dig behind it, and if it sinks, throw the in.',
      },
      cover2man: {
        key: 'trail technique under',
        throw: ['Y', 'X'],
        why: 'The in breaks away from a defender trailing from behind, and the hitch stops in front of the corner.',
      },
      tampa2: {
        key: 'the middle linebacker',
        throw: ['Y', 'Z'],
        why: 'The middle linebacker runs with the seam, so the in and the dig have the middle underneath.',
      },
      cover3: {
        key: 'the hook defender',
        throw: ['Y', 'Z'],
        why: 'High and low on the hook defender: if it sits on the in, throw the dig behind it; if it sinks, throw the in.',
      },
      cover4: {
        key: 'the inside quarter safety',
        throw: ['Y', 'X'],
        why: 'The safety carries the seam and the corner caps the dig, so the in is open underneath, with the backside hitch next.',
      },
      cover6: {
        key: 'the inside quarter safety',
        throw: ['Y'],
        why: 'The trips side plays quarters, so the dig is capped and the in is open underneath; the backside hitch faces a squatting corner.',
      },
    },
  },
  'y-cross': {
    hot: ['H', 'RB'],
    vs: {
      cover0: {
        key: 'nobody deep and a free rusher',
        throw: ['H', 'RB'],
        why: 'Pressure is coming free and the cross takes too long, so throw the flat now.',
      },
      cover1: {
        key: 'the man on the Y',
        throw: ['Y', 'H'],
        why: 'The deep cross runs away from the safety in man, all the way across the field.',
      },
      cover2: {
        key: 'the weak hook defender',
        throw: ['Y', 'H'],
        why: 'The cross runs behind the linebackers and under the half safety; if the hook to curl defender sinks under it, the flat is open.',
      },
      cover2man: {
        key: 'the man on the flat',
        throw: ['H', 'Y'],
        why: 'The flat runs away from a linebacker in man with no flat help; the cross is next if the safety stays high.',
      },
      tampa2: {
        key: 'the middle linebacker',
        throw: ['H', 'Y'],
        why: 'The middle linebacker drops under the cross, so take the flat underneath; throw the cross only once it clears.',
      },
      cover3: {
        key: 'the curl to flat defender',
        throw: ['Y', 'H'],
        why: 'The go clears the corner and the post holds the middle safety, so the cross lands in the open third; if the curl to flat defender sinks, throw the flat.',
      },
      cover4: {
        key: 'the apex defender',
        throw: ['H'],
        why: 'Four deep sit on top of the cross, so the flat is the throw underneath.',
      },
      cover6: {
        key: 'the flat defender',
        throw: ['H', 'Y'],
        why: 'The cross runs toward the Cover 2 side with the flat under it: throw the flat if the corner sits deep, or the cross if the corner squats.',
      },
    },
  },
}

/**
 * The read for this snap: the hot throw when a rusher is free, otherwise the coverage read,
 * with the flipped answer when the play is mirrored and the coverage cares which side is which.
 */
export function readFor(
  conceptId: string,
  coverage: Coverage,
  freeRusher: boolean,
  mirror = false,
): ReadRule {
  const reads = READ_RULES[conceptId] ?? READ_RULES.smash
  if (reads == null) throw new Error('no read rules')
  if (freeRusher && coverage !== 'cover0') {
    return {
      key: 'the free rusher',
      throw: reads.hot,
      why: 'A rusher came free, so the ball has to come out now to the quick route, before the rusher gets there.',
    }
  }
  const rule = reads.vs[coverage]
  return mirror && rule.mirror != null ? { ...rule, throw: rule.mirror } : rule
}
