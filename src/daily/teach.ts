import { blitzChance, DISGUISE_CHANCE, PRESS_CHANCE, TELL_CHANCE } from './daily'
import { flipShell, type Snap, type SnapSpec } from './engine'
import { COVERAGE_LESSON, COVERAGE_NAME, COVERAGES, type Coverage, type Shell } from './field'
import type { Grade } from './grade'
import { COVERAGE_RULES } from './rules'

/** Words for the play screen and the teach tape, worked out from the snap and its grade. */

export function ordinal(n: number): string {
  return n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`
}

export const FORMATION_SAY: Record<string, string> = {
  doubles: 'Doubles: two receivers each side',
  trips: 'Trips: three receivers to one side',
  bunch: 'Bunch: three receivers stacked tight to one side',
}

/** What the defense gives away before the snap: the safeties, tight corners, a backer walking up. */
export interface Look {
  shell: Shell
  tight: boolean
  walk: boolean
}

export function lookOf(spec: SnapSpec): Look {
  const rule = COVERAGE_RULES[spec.coverage]
  return {
    shell: spec.disguise ? flipShell(rule.shell) : rule.shell,
    tight: rule.family === 'man' && spec.press,
    walk: spec.blitz && spec.tell,
  }
}

/** What the defense shows before the snap, in plain words. */
export function lookText(snap: Snap): string {
  const look = lookOf(snap.spec)
  const deep =
    look.shell === 'two-high'
      ? '2 safeties deep'
      : look.shell === 'one-high'
        ? '1 safety deep'
        : 'Nobody deep'
  const corners = look.tight ? 'corners tight' : 'corners off'
  const walk = look.walk ? ', a backer walking up' : ''
  return `${deep}, ${corners}${walk}`
}

export interface CoverageOdds {
  coverage: Coverage
  /** Whole percent. The list adds up to 100. */
  pct: number
}

/**
 * How likely each coverage is, given only what the look shows. The odds come from how the
 * snaps are made: every coverage is as likely as any other, a defense shows the other shell
 * on some snaps, man corners press on some, and a blitzer walks up on some. So a coverage
 * that can't show this look gets no odds, and the real one always has some.
 */
export function coverageOdds(look: Look): CoverageOdds[] {
  const weights = COVERAGES.map((coverage) => {
    const rule = COVERAGE_RULES[coverage]
    const shell =
      look.shell === rule.shell
        ? 1 - DISGUISE_CHANCE
        : look.shell === flipShell(rule.shell)
          ? DISGUISE_CHANCE
          : 0
    const man = rule.family === 'man'
    const corners = man ? (look.tight ? PRESS_CHANCE : 1 - PRESS_CHANCE) : look.tight ? 0 : 1
    const shows = blitzChance(coverage) * TELL_CHANCE
    const walk = look.walk ? shows : 1 - shows
    return { coverage, w: shell * corners * walk }
  }).filter((x) => x.w > 0)
  const sum = weights.reduce((total, x) => total + x.w, 0)
  if (sum <= 0) return []
  // Whole percents that still add up to 100: round down, then hand out what is left to the
  // biggest remainders.
  const raw = weights.map((x) => ({ coverage: x.coverage, exact: (x.w / sum) * 100 }))
  const out = raw.map((x) => ({ coverage: x.coverage, pct: Math.floor(x.exact) }))
  let left = 100 - out.reduce((total, x) => total + x.pct, 0)
  const order = raw
    .map((x, i) => ({ i, rest: x.exact - Math.floor(x.exact) }))
    .sort((a, b) => b.rest - a.rest)
  for (const { i } of order) {
    if (left <= 0) break
    const entry = out[i]
    if (entry != null) entry.pct += 1
    left -= 1
  }
  return out.sort(
    (a, b) => b.pct - a.pct || COVERAGES.indexOf(a.coverage) - COVERAGES.indexOf(b.coverage),
  )
}

/** The odds as one line: "Cover 3 31%, Tampa 2 17% or Cover 1 14%". */
export function oddsText(odds: readonly CoverageOdds[], top = 3): string {
  return list(odds.slice(0, top).map((o) => `${COVERAGE_NAME[o.coverage]} ${pctText(o.pct)}`))
}

export function pctText(pct: number): string {
  return pct < 1 ? 'under 1%' : `${pct}%`
}

export function resultWords(grade: Grade): string {
  const out = grade.outcome
  if (out.result === 'complete') return grade.td ? 'Touchdown' : `Caught, +${grade.yards}`
  if (out.result === 'breakup') return 'Broken up'
  if (out.result === 'tipped') return 'Tipped'
  if (out.result === 'pick') return 'Picked off'
  if (out.result === 'sack') return 'Sacked'
  return 'Thrown away'
}

export interface TeachStep {
  title: string
  body: string
  /** The moment of the play to show. */
  t: number
  read: boolean
  routes: boolean
  zones: boolean
  deep: boolean
  highlight: number[]
}

function list(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? ''
  return `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`
}

/** Four steps from the look before the snap to the throw that scores 200. */
export function teachSteps(
  snap: Snap,
  grade: Grade,
  look: string,
  odds: readonly CoverageOdds[],
): TeachStep[] {
  const spec = snap.spec
  const bestAt = grade.best?.at ?? Math.min(1.4, snap.pressureT)
  return [
    {
      title: 'Before the snap',
      body: `${look}. The odds on that look: ${oddsText(odds)}.`,
      t: 0,
      read: false,
      routes: true,
      zones: false,
      deep: true,
      highlight: [],
    },
    {
      title: 'The coverage',
      body: `It was ${COVERAGE_NAME[spec.coverage]}${spec.disguise ? ', rotated after the snap' : ''}. ${COVERAGE_LESSON[spec.coverage]}`,
      t: Math.min(1, snap.pressureT * 0.4),
      read: false,
      routes: false,
      zones: true,
      deep: false,
      highlight: [],
    },
    {
      title: 'The key',
      body: `${grade.key}. ${grade.why}`,
      t: Math.max(0.3, bestAt - 0.3),
      read: false,
      routes: true,
      zones: true,
      deep: false,
      highlight: grade.best != null ? [grade.best.target] : [],
    },
    {
      title: 'The throw',
      body: grade.best != null ? `${grade.bestSay}.` : grade.bestSay,
      t: bestAt,
      read: true,
      routes: false,
      zones: false,
      deep: false,
      highlight: grade.best != null ? [grade.best.target] : [],
    },
  ]
}
