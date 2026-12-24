/**
 * One answer per play from three sources: the code's chart, a model's second look and the
 * coach's corrections. Pure.
 *
 * - The coach's correction always wins.
 * - Code and model agree: use it.
 * - They disagree, either is unsure, or the model is under `MIN_AI_CONFIDENCE`: keep the code's
 *   answer and flag the play for review, with the reason.
 * - The model says the snap frame is wrong: flag the snap.
 * - The code skipped the play as a kick and the model says it isn't one: flag it, and leave it
 *   uncharted until someone looks.
 */
import type { ChartCorrection } from '../vision/autoChart'
import type { AiResponse } from './aiPass'

export const MIN_AI_CONFIDENCE = 0.7

export type Family = 'run' | 'pass'
export type Kick = 'none' | 'kickoff' | 'punt' | 'field goal'
export type Source = 'coach' | 'code and AI' | 'code'

export interface CodeAnswer {
  status: 'charted' | 'needs tap' | 'skipped'
  /** The code's play type, e.g. "inside run left" or "quick pass"; null when it has none. */
  playType: string | null
  /** The kick it was skipped as, for a skipped play. */
  skippedAs: string | null
}

export interface ReviewFlag {
  what: 'play type' | 'snap' | 'kick'
  reason: string
}

export interface Combined {
  /** The play type to show: the coach's, or the code's own label. Null when none is known. */
  playType: string | null
  playTypeSource: Source | null
  /** Run or pass for the play type shown. */
  family: Family | null
  kick: Kick
  kickSource: Source
  /** False while the play is a kick, or waits for a look at a disputed skip. */
  chart: boolean
  review: ReviewFlag[]
}

/** Run or pass for one of the code's play types (screens and play action are passes). */
export function familyOf(playType: string | null): Family | null {
  if (playType == null) return null
  if (/\brun\b/.test(playType)) return 'run'
  if (/pass|screen|play action/.test(playType)) return 'pass'
  return null
}

const KICKS: readonly Kick[] = ['none', 'kickoff', 'punt', 'field goal']
const asKick = (v: string | null | undefined): Kick | null =>
  v != null && (KICKS as readonly string[]).includes(v)
    ? (v as Kick)
    : v === 'punt or field goal'
      ? 'punt'
      : null

function coachSays(corrections: readonly ChartCorrection[], field: ChartCorrection['field']) {
  return [...corrections].reverse().find((c) => c.field === field && c.id == null)?.coach ?? null
}

export function combineAnswers(input: {
  code: CodeAnswer
  ai: AiResponse | null
  corrections: readonly ChartCorrection[]
}): Combined {
  const { code, ai, corrections } = input
  const review: ReviewFlag[] = []
  const sure = ai != null && ai.confidence >= MIN_AI_CONFIDENCE

  // Kick or not.
  const coachKick = asKick(coachSays(corrections, 'kick'))
  const codeKick: Kick = code.status === 'skipped' ? (asKick(code.skippedAs) ?? 'kickoff') : 'none'
  let kick: Kick = codeKick
  let kickSource: Source = 'code'
  if (coachKick) {
    kick = coachKick
    kickSource = 'coach'
  } else if (ai) {
    const aiKick = ai.kick === 'unsure' ? null : ai.kick
    if (aiKick != null && sure && (aiKick === 'none') === (codeKick === 'none')) {
      kickSource = 'code and AI'
    } else if (codeKick !== 'none' && ai.kick === 'none') {
      review.push({
        what: 'kick',
        reason: `Skipped as a ${codeKick}, but the AI says it isn't a kick (${ai.reason}).`,
      })
    } else if (codeKick === 'none' && aiKick != null && aiKick !== 'none') {
      review.push({ what: 'kick', reason: `The AI says this is a ${aiKick} (${ai.reason}).` })
    } else if (ai.kick === 'unsure') {
      review.push({ what: 'kick', reason: `The AI couldn't tell whether this is a kick.` })
    }
  }

  // Snap.
  if (ai && !ai.isSnapFrame && coachSays(corrections, 'snap') !== 'right') {
    review.push({ what: 'snap', reason: `The AI says the snap frame is off (${ai.reason}).` })
  }

  // Run or pass.
  const coachType = coachSays(corrections, 'playType')
  let playType: string | null = code.playType
  let playTypeSource: Source | null = code.playType ? 'code' : null
  if (coachType) {
    playType = coachType
    playTypeSource = 'coach'
  } else if (ai && kick === 'none') {
    const codeFamily = familyOf(code.playType)
    const aiFamily = ai.playType === 'unsure' ? null : ai.playType
    if (codeFamily != null && aiFamily != null && codeFamily === aiFamily && sure) {
      playTypeSource = 'code and AI'
    } else if (codeFamily == null || aiFamily == null) {
      review.push({
        what: 'play type',
        reason:
          codeFamily == null
            ? 'The code found no play type.'
            : `The AI couldn't tell run from pass.`,
      })
    } else if (codeFamily !== aiFamily) {
      review.push({
        what: 'play type',
        reason: `The code says ${codeFamily}, the AI says ${aiFamily} (${ai.reason}).`,
      })
    } else {
      review.push({
        what: 'play type',
        reason: `The AI agrees but isn't sure (${Math.round(ai.confidence * 100)}%).`,
      })
    }
  }

  return {
    playType,
    playTypeSource,
    family: familyOf(playType),
    kick,
    kickSource,
    chart: kick === 'none' && (code.status !== 'skipped' || kickSource === 'coach'),
    review,
  }
}
