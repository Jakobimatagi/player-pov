import { COVERAGE_INFO, type Coverage } from './coverages'
import type { SnapSim } from './sim'
import { resolveThrow, type Outcome, type ThrowResult } from './throw'

/**
 * Points for one snap, out of 100:
 *   40 for a completion, plus a yard a point up to 20,
 *   20 for the right read (the coach's answer, or the best throw at that moment),
 *   20 for naming the coverage.
 */

export const SNAP_MAX = 100

export interface SnapScore {
  completion: number
  yards: number
  read: number
  call: number
  total: number
}

/** How good a throw is, for ranking reads: catches are worth their yards, picks cost. */
export function throwValue(outcome: Outcome, yards: number): number {
  if (outcome === 'complete') return 10 + yards
  if (outcome === 'interception') return -25
  if (outcome === 'sack') return -8
  return 0
}

export interface ReadVerdict {
  /** The throw the grade expected at this moment. */
  best: number
  /** Whether the throw was the right one. */
  right: boolean
  /** Where the answer came from. */
  source: 'coach' | 'board'
  /** The coach's note, when the answer was the coach's. */
  note?: string
}

/** Receivers ranked by what the throw would have gained if the ball came out at throwT. */
export function rankReads(
  sim: SnapSim,
  throwT: number,
): { target: number; value: number; result: ThrowResult }[] {
  return sim.eligible
    .map((target) => {
      const result = resolveThrow(sim, target, throwT)
      return { target, value: throwValue(result.outcome, result.yards), result }
    })
    .sort((a, b) => b.value - a.value || b.result.window - a.result.window)
}

/**
 * Was it the right read? With a coach's key, the right read is the receiver the coach
 * named for this coverage. Without one, it is the best throw open at that moment, or
 * anything within a couple of yards of it that was not picked off.
 */
export function judgeRead(
  sim: SnapSim,
  result: ThrowResult,
  key?: { target: number; note?: string } | null,
): ReadVerdict {
  if (key != null && key.target >= 0) {
    return {
      best: key.target,
      right: result.target === key.target,
      source: 'coach',
      ...(key.note ? { note: key.note } : {}),
    }
  }
  const ranked = rankReads(sim, result.throwT)
  const top = ranked[0]
  if (top == null) return { best: -1, right: false, source: 'board' }
  if (result.outcome === 'sack') return { best: top.target, right: false, source: 'board' }
  const mine = ranked.find((row) => row.target === result.target)
  const right =
    mine != null &&
    mine.result.outcome !== 'interception' &&
    (mine.target === top.target || mine.value >= top.value - 2)
  return { best: top.target, right, source: 'board' }
}

export function scoreSnap(
  result: ThrowResult,
  readRight: boolean,
  called: Coverage | null,
  truth: Coverage,
): SnapScore {
  const completion = result.outcome === 'complete' ? 40 : 0
  const yards = result.outcome === 'complete' ? Math.max(0, Math.min(20, result.yards)) : 0
  const read = readRight ? 20 : 0
  const call = called === truth ? 20 : 0
  return { completion, yards, read, call, total: completion + yards + read + call }
}

/** One line on how the throw went, for the result card. */
export function outcomeLine(sim: SnapSim, result: ThrowResult): string {
  const who = sim.labels[result.target] ?? ''
  if (result.outcome === 'sack')
    return 'Sacked. The ball has to come out before the rush gets home.'
  if (result.outcome === 'interception') {
    return `Picked off. ${sim.labels[result.defender] ?? 'A defender'} beat ${who} to the ball.`
  }
  if (result.outcome === 'incomplete')
    return `Incomplete to ${who}. The window closed before the ball got there.`
  return `Complete to ${who} for ${result.yards} ${Math.abs(result.yards) === 1 ? 'yard' : 'yards'}.`
}

export function coverageName(coverage: Coverage): string {
  return COVERAGE_INFO[coverage].name
}
