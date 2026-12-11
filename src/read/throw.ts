import type { Point } from './offense'
import { defenderSpeed, simAt, type SnapSim } from './sim'

/**
 * Where a throw ends up. The ball leaves the QB, flies to where the receiver will be,
 * and every defender gets a short reaction time and then runs straight at that spot.
 * The window is how much earlier the receiver gets there than the closest defender.
 */

export const BALL_SPEED = 27
/** A defender within this many yards of the catch point can play the ball. */
export const REACH = 1
/** Zone defenders see the QB; man defenders have their back to him. */
const REACT_ZONE = 0.3
const REACT_MAN = 0.42
/** Breaking on the ball is a little slower than a straight sprint. */
const CLOSE = 0.9

export type Outcome = 'complete' | 'incomplete' | 'interception' | 'sack'

export interface ThrowResult {
  outcome: Outcome
  target: number
  throwT: number
  catchT: number
  catch: Point
  /** Seconds the receiver beats the closest defender to the ball by. Negative: the defender is first. */
  window: number
  /** Index of the defender closest to playing the ball, or -1. */
  defender: number
  /** When that defender gets there. */
  defenderT: number
  /** Yards past the line of scrimmage, after the catch. 0 unless complete. */
  yards: number
}

/** The window, in seconds, at or above which the ball is caught. */
export const OPEN_WINDOW = 0.05
/** At or below this, the defender is there first and takes it away. */
export const PICK_WINDOW = -0.35

const hand: Point = { x: 0, y: 0 }
const spot: Point = { x: 0, y: 0 }

/** Flight time to where the receiver will be, solved by a few rounds of leading him. */
function lead(sim: SnapSim, target: number, throwT: number): { catchT: number; at: Point } {
  simAt(sim, sim.qb, throwT, hand)
  let flight = 0.5
  const at: Point = { x: 0, y: 0 }
  for (let k = 0; k < 6; k += 1) {
    simAt(sim, target, throwT + flight, at)
    const dist = Math.hypot(at.x - hand.x, at.y - hand.y)
    // A longer ball goes higher and hangs a little longer.
    flight = 0.08 + dist / BALL_SPEED + Math.max(0, dist - 25) * 0.01
  }
  simAt(sim, target, throwT + flight, at)
  return { catchT: throwT + flight, at }
}

export function resolveThrow(sim: SnapSim, target: number, throwT: number): ThrowResult {
  const { catchT, at } = lead(sim, target, throwT)
  let window = Infinity
  let defender = -1
  let defenderT = Infinity
  for (let i = 0; i < sim.count; i += 1) {
    if (sim.teams[i] !== 'defense') continue
    const role = sim.roles[i]
    if (role != null && (role.kind === 'rush' || role.kind === 'blitz')) continue
    const react = role?.kind === 'man' ? REACT_MAN : REACT_ZONE
    const goT = throwT + react
    simAt(sim, i, Math.min(goT, catchT), spot)
    const dist = Math.max(0, Math.hypot(spot.x - at.x, spot.y - at.y) - REACH)
    const arrive =
      goT >= catchT
        ? dist <= 0
          ? catchT
          : Infinity
        : goT + dist / (defenderSpeed(sim.positions[i] ?? 'S') * CLOSE)
    const w = arrive - catchT
    if (w < window) {
      window = w
      defender = i
      defenderT = arrive
    }
  }
  let outcome: Outcome = 'incomplete'
  if (window >= OPEN_WINDOW) outcome = 'complete'
  else if (window <= PICK_WINDOW) outcome = 'interception'
  const yac =
    outcome === 'complete' ? Math.min(9, Math.max(0, (Math.min(window, 2) - OPEN_WINDOW) * 7)) : 0
  const yards = outcome === 'complete' ? Math.round(at.x - sim.losX + yac) : 0
  return {
    outcome,
    target,
    throwT,
    catchT,
    catch: { x: at.x, y: at.y },
    window: Number.isFinite(window) ? window : 3,
    defender,
    defenderT,
    yards,
  }
}

/** Held too long: the rush gets home. */
export function sackResult(sim: SnapSim): ThrowResult {
  const p = simAt(sim, sim.qb, sim.pressureT, { x: 0, y: 0 })
  return {
    outcome: 'sack',
    target: -1,
    throwT: sim.pressureT,
    catchT: sim.pressureT,
    catch: p,
    window: -Infinity,
    defender: -1,
    defenderT: sim.pressureT,
    yards: Math.round(p.x - sim.losX),
  }
}

/** Every receiver's window if the ball came out at throwT, best first. */
export function readBoard(
  sim: SnapSim,
  throwT: number,
): { target: number; window: number; outcome: Outcome }[] {
  return sim.eligible
    .map((target) => {
      const result = resolveThrow(sim, target, throwT)
      return { target, window: result.window, outcome: result.outcome }
    })
    .sort((a, b) => b.window - a.window)
}

/**
 * The best throw on the whole snap, and when: the most a throw would have gained,
 * scanned every tenth of a second until the rush gets home.
 */
export function bestThrow(sim: SnapSim): {
  target: number
  throwT: number
  window: number
  value: number
} {
  let best = { target: sim.eligible[0] ?? -1, throwT: 0.6, window: -Infinity, value: -Infinity }
  for (let t = 0.5; t < sim.pressureT - 0.05; t += 0.1) {
    for (const target of sim.eligible) {
      const result = resolveThrow(sim, target, t)
      const value =
        result.outcome === 'complete'
          ? 10 + result.yards
          : result.outcome === 'interception'
            ? -25
            : 0
      if (value > best.value || (value === best.value && result.window > best.window)) {
        best = { target, throwT: t, window: result.window, value }
      }
    }
  }
  return best
}
