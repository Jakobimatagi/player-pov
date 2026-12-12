import type { RuleFields } from '../data/rules'
import type { Team } from '../play/types'

/**
 * Example answers shown as placeholders in a position's 3 A's and 3 R's. A receiver sees
 * receiver examples, a corner sees corner examples, so the hint never reads like another
 * position's job.
 */

export type HintGroup =
  | 'qb'
  | 'back'
  | 'receiver'
  | 'line'
  | 'front'
  | 'backer'
  | 'corner'
  | 'safety'

type Hints = Record<keyof RuleFields, string>

const OPTIONAL = 'Optional'

const HINTS: Record<HintGroup, Hints> = {
  qb: {
    alignment: 'e.g. Gun, 5 yards, heels on the ball',
    assignment: 'e.g. Flood read: corner, flat, check down',
    adjustment: 'e.g. vs blitz, hot to the back in the flat',
    keyRead: 'e.g. Flat defender to the trips side',
    recognize: 'e.g. He sinks = flat is open; he widens = corner',
    react: 'e.g. Hitch and throw, ball out by the top of the drop',
    notes: OPTIONAL,
  },
  back: {
    alignment: 'e.g. Offset left, toes at the QB’s heels',
    assignment: 'e.g. Check release: scan A to B gap, then swing',
    adjustment: 'e.g. vs edge pressure to your side, stay in and block',
    keyRead: 'e.g. Inside linebacker to your side',
    recognize: 'e.g. He blitzes = pick him up; he drops = release',
    react: 'e.g. Square up in the hole, then leak to the flat',
    notes: OPTIONAL,
  },
  receiver: {
    alignment: 'e.g. Top of the numbers, on the ball',
    assignment: 'e.g. Dig at 12, settle in the window',
    adjustment: 'e.g. vs press, inside release and push to 14',
    keyRead: 'e.g. Backside hook defender',
    recognize: 'e.g. He runs with the back = window opens behind him',
    react: 'e.g. Break across his face, eyes to the QB',
    notes: OPTIONAL,
  },
  line: {
    alignment: 'e.g. 2-foot split, three-point stance',
    assignment: 'e.g. Slide left, inside gap first',
    adjustment: 'e.g. vs odd front, help the center on the nose',
    keyRead: 'e.g. Near linebacker’s first step',
    recognize: 'e.g. He fills the gap = blitz; he drops = look for work',
    react: 'e.g. Pick up the inside rusher, then help outside',
    notes: OPTIONAL,
  },
  front: {
    alignment: 'e.g. 3-technique, outside shade of the guard',
    assignment: 'e.g. Penetrate the B gap, rush the passer',
    adjustment: 'e.g. vs a tight end to your side, kick out to a 5',
    keyRead: 'e.g. Guard’s helmet and hands',
    recognize: 'e.g. Guard pulls = trap or counter coming',
    react: 'e.g. Squeeze down and close the hole',
    notes: OPTIONAL,
  },
  backer: {
    alignment: 'e.g. 5 yards deep, stacked over the guard',
    assignment: 'e.g. A-gap run fit, hook zone on a pass',
    adjustment: 'e.g. vs motion to your side, bump out over #2',
    keyRead: 'e.g. Guard to the backfield',
    recognize: 'e.g. Guard pulls = run is going away',
    react: 'e.g. Scrape over the top and fill',
    notes: OPTIONAL,
  },
  corner: {
    alignment: 'e.g. 7 yards off, outside leverage on #1',
    assignment: 'e.g. Deep outside third',
    adjustment: 'e.g. vs a tight split, play inside leverage',
    keyRead: 'e.g. #1 receiver’s stem, then the QB',
    recognize: 'e.g. #1 runs short = #2 is coming to your zone',
    react: 'e.g. Sink under the corner route, break on the throw',
    notes: OPTIONAL,
  },
  safety: {
    alignment: 'e.g. 12 yds deep, split the hash and the numbers',
    assignment: 'e.g. Deep half, nothing gets behind you',
    adjustment: 'e.g. vs Trips, rotate to the middle of the field',
    keyRead: 'e.g. #2 receiver to the QB',
    recognize: 'e.g. #2 vertical = seam is coming; #2 out = flood',
    react: 'e.g. Carry #2 vertical, break on the throw',
    notes: OPTIONAL,
  },
}

const BY_POSITION: Record<string, HintGroup> = {
  QB: 'qb',
  RB: 'back',
  FB: 'back',
  WR: 'receiver',
  TE: 'receiver',
  LT: 'line',
  LG: 'line',
  C: 'line',
  RG: 'line',
  RT: 'line',
  OL: 'line',
  DE: 'front',
  DT: 'front',
  NT: 'front',
  DL: 'front',
  LB: 'backer',
  CB: 'corner',
  S: 'safety',
}

const OFFENSE_GROUPS: ReadonlySet<HintGroup> = new Set(['qb', 'back', 'receiver', 'line'])

/**
 * Which set of examples fits a player. The position decides when it belongs to the
 * player's side of the ball; otherwise the side does (receivers for offense, safeties
 * for defense), so an offensive player never gets a defensive example.
 */
export function hintGroup(side: Team, position?: string | null): HintGroup {
  const group = position == null ? undefined : BY_POSITION[position.toUpperCase()]
  if (group != null && OFFENSE_GROUPS.has(group) === (side === 'offense')) return group
  return side === 'offense' ? 'receiver' : 'safety'
}

/** The placeholder for one answer, for a player on `side` at `position`. */
export function ruleHint(key: keyof RuleFields, side: Team, position?: string | null): string {
  return HINTS[hintGroup(side, position)][key]
}
