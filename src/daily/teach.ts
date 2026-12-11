import type { Snap } from './engine'
import { COVERAGE_LESSON, COVERAGE_NAME, COVERAGES, type Coverage } from './field'
import type { Grade } from './grade'
import { COVERAGE_RULES } from './rules'

/** Words for the play screen and the teach tape, worked out from the snap and its grade. */

export function ordinal(n: number): string {
  return n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`
}

export const FORMATION_SAY: Record<string, string> = {
  doubles: 'Doubles: two receivers each side',
  trips: 'Trips: three receivers to one side',
}

/** What the defense shows before the snap, in plain words. */
export function lookText(snap: Snap): string {
  const spec = snap.spec
  const deep =
    snap.shellShown === 'two-high'
      ? '2 safeties deep'
      : snap.shellShown === 'one-high'
        ? '1 safety deep'
        : 'Nobody deep'
  const man = COVERAGE_RULES[spec.coverage].family === 'man'
  const corners = man && spec.press ? 'corners tight' : 'corners off'
  const walk = spec.blitz && spec.tell ? ', a backer walking up' : ''
  return `${deep}, ${corners}${walk}`
}

/** The coverages a shell can turn out to be. */
export function couldBe(snap: Snap): Coverage[] {
  return COVERAGES.filter((c) => COVERAGE_RULES[c].shell === snap.shellShown)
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
  could: readonly Coverage[],
): TeachStep[] {
  const spec = snap.spec
  const bestAt = grade.best?.at ?? Math.min(1.4, snap.pressureT)
  return [
    {
      title: 'Before the snap',
      body: `${look}. That look can be ${list(could.map((c) => COVERAGE_NAME[c]))}.`,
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
