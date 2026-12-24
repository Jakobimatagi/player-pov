import { toGoalOf } from './daily'
import {
  ballHeight,
  defenderAt,
  endLineOf,
  type Flight,
  offenseAt,
  qbAt,
  reactAt,
  type Snap,
} from './engine'
import { dist, FIELD_W, lerp, type Pt } from './field'
import type { Grade } from './grade'

/**
 * What the field shows at each moment of a played snap, worked out from its grade, so the
 * picture always matches the result: a catch runs to the spot the yards say, a pick ends in
 * the defender's hands, a ball knocked down or tipped falls to the turf, a throwaway sails
 * out of bounds and a sack puts the quarterback down. Nothing here is random.
 */

/** Yards a second a receiver runs after the catch. */
const YAC_SPEED = 7
/** How far and how long a defender runs back a pick. */
const RETURN_YARDS = 5
const RETURN_TIME = 0.8
/** How long a loose ball takes to hit the turf, and how far it skips. */
const LOOSE_TIME = 0.45
const KNOCK_YARDS = 2
const TIP_YARDS = 3
/** How long the end of the play stays on screen before the grade. */
const HOLD = 0.6
/** A throwaway lands this far past the sideline. */
const OUT_OF_BOUNDS = 3
const AWAY_SPEED = 19
const AWAY_BASE = 0.15

export interface Ball {
  at: Pt
  /** Height in yards; 2 is in a player's hands, 0 is on the turf. */
  h: number
}

export interface Frame {
  /** The ball, or null once it is out of play off the field. */
  ball: Ball | null
  offense: (i: number) => Pt
  defense: (k: number) => Pt
  /** The quarterback is on the turf: the sack got home. */
  qbDown: boolean
}

type Plan =
  | {
      kind: 'complete'
      flight: Flight
      tc: number
      end: Pt
      run: number
      tackler: number | null
      td: boolean
    }
  | { kind: 'pick'; flight: Flight; tc: number; by: number; spot: Pt; back: Pt }
  | { kind: 'loose'; flight: Flight; tc: number; spot: Pt; h0: number; land: Pt }
  | { kind: 'away'; at: number; from: Pt; to: Pt; T: number }
  | { kind: 'sack'; at: number }

const ease = (u: number) => {
  const v = Math.min(1, Math.max(0, u))
  return v * (2 - v)
}

function coverDefenders(snap: Snap): number[] {
  return snap.defense.flatMap((d, k) => (d.role.kind === 'rush' ? [] : [k]))
}

/** One step along the line from a to b, `yards` long. */
function past(a: Pt, b: Pt, yards: number): Pt {
  const len = dist(a, b)
  if (len === 0) return { x: b.x, d: b.d + yards }
  return { x: b.x + ((b.x - a.x) / len) * yards, d: b.d + ((b.d - a.d) / len) * yards }
}

const plans = new WeakMap<Grade, Plan>()

function planOf(snap: Snap, grade: Grade): Plan {
  const known = plans.get(grade)
  if (known != null) return known
  const plan = makePlan(snap, grade)
  plans.set(grade, plan)
  return plan
}

function makePlan(snap: Snap, grade: Grade): Plan {
  const out = grade.outcome
  if (out.result === 'sack' || (out.flight == null && grade.at == null)) {
    return { kind: 'sack', at: snap.pressureT }
  }
  const flight = out.flight
  if (flight == null) {
    // Thrown away: over the outside receiver's head and out of bounds on his side.
    const at = grade.at ?? 0
    const from = qbAt(at)
    let wide = from
    for (const i of snap.eligible) {
      const p = offenseAt(snap, i, at)
      if (Math.abs(p.x - FIELD_W / 2) > Math.abs(wide.x - FIELD_W / 2)) wide = p
    }
    const left = wide.x < FIELD_W / 2
    const to = {
      x: left ? -OUT_OF_BOUNDS : FIELD_W + OUT_OF_BOUNDS,
      d: Math.min(awayDepth(snap), Math.max(4, wide.d + 3)),
    }
    return { kind: 'away', at, from, to, T: AWAY_BASE + dist(from, to) / AWAY_SPEED }
  }
  const cut = out.cut ?? 1
  const tc = flight.t0 + flight.T * cut

  if (out.result === 'complete') {
    const toGoal = toGoalOf(snap.spec)
    // A catch in the end zone is a touchdown where it is caught; one short of it runs in.
    const end = {
      x: flight.to.x,
      d: !grade.td
        ? grade.yards
        : flight.to.d >= toGoal
          ? flight.to.d
          : Math.min(toGoal + 1.5, deepest(snap)),
    }
    const run = Math.max(0.3, Math.abs(end.d - flight.to.d) / YAC_SPEED)
    let tackler: number | null = null
    let near = Infinity
    for (const k of coverDefenders(snap)) {
      const gap = dist(reactAt(snap, k, flight, tc), flight.to)
      if (gap < near) {
        near = gap
        tackler = k
      }
    }
    return { kind: 'complete', flight, tc, end, run, tackler, td: grade.td }
  }

  const spot = cut < 1 ? lerp(flight.from, flight.to, cut) : flight.to
  if (out.result === 'pick' && out.by != null) {
    // Mid-flight the ball is where the defender reached it; at the catch spot it is wherever
    // he got to.
    const caught = cut < 1 ? spot : reactAt(snap, out.by, flight, tc)
    return {
      kind: 'pick',
      flight,
      tc,
      by: out.by,
      spot: caught,
      back: { x: caught.x, d: caught.d - RETURN_YARDS },
    }
  }

  // Broken up at the catch spot, or tipped on the way: the ball comes loose and drops.
  const h0 = ballHeight(flight.type, cut)
  if (out.result === 'tipped') {
    return { kind: 'loose', flight, tc, spot, h0, land: past(flight.from, spot, TIP_YARDS) }
  }
  const hitter = out.by != null && out.by >= 0 ? reactAt(snap, out.by, flight, tc) : flight.from
  return { kind: 'loose', flight, tc, spot, h0, land: past(hitter, spot, KNOCK_YARDS) }
}

/** When the replay of this snap is over. */
/** The deepest a runner can go: a yard inside the end line, or anywhere on an open field. */
function deepest(snap: Snap): number {
  const end = endLineOf(snap.spec)
  return end == null ? Infinity : end - 1
}

/** A ball thrown away lands out of bounds, short of the end line when there is one. */
function awayDepth(snap: Snap): number {
  return Math.min(20, deepest(snap))
}

export function playEnd(snap: Snap, grade: Grade): number {
  const plan = planOf(snap, grade)
  switch (plan.kind) {
    case 'complete':
      return plan.tc + plan.run + HOLD
    case 'pick':
      return plan.tc + RETURN_TIME + HOLD
    case 'loose':
      return plan.tc + LOOSE_TIME + HOLD
    case 'away':
      return plan.at + plan.T + HOLD
    case 'sack':
      return plan.at + HOLD
  }
}

/** Where the result happened: the spot for the words on the field. */
export function resultSpot(snap: Snap, grade: Grade): Pt {
  const plan = planOf(snap, grade)
  switch (plan.kind) {
    case 'complete':
      return plan.end
    case 'pick':
      return plan.spot
    case 'loose':
      return plan.land
    case 'away':
      return plan.from
    case 'sack':
      return qbAt(plan.at)
  }
}

function inHand(t: number): Ball {
  const qb = qbAt(t)
  return { at: { x: qb.x + 0.6, d: qb.d + 0.3 }, h: 2 }
}

function onFlight(flight: Flight, t: number): Ball {
  const u = Math.min(1, Math.max(0, (t - flight.t0) / flight.T))
  return { at: lerp(flight.from, flight.to, u), h: ballHeight(flight.type, u) }
}

/** The field at time t of a played snap. */
export function frameAt(snap: Snap, grade: Grade, t: number): Frame {
  const plan = planOf(snap, grade)
  const route = (i: number) => offenseAt(snap, i, t)
  const before = (k: number) => defenderAt(snap, k, t)

  if (plan.kind === 'sack') {
    const down = t >= plan.at
    const qb = qbAt(Math.min(t, plan.at))
    return {
      ball: down ? { at: { x: qb.x + 0.5, d: qb.d }, h: 0.4 } : inHand(t),
      offense: route,
      defense: before,
      qbDown: down,
    }
  }

  if (plan.kind === 'away') {
    let ball: Ball | null = inHand(t)
    if (t > plan.at) {
      const u = (t - plan.at) / plan.T
      ball = u >= 1 ? null : { at: lerp(plan.from, plan.to, u), h: ballHeight('touch', u) }
    }
    return { ball, offense: route, defense: before, qbDown: false }
  }

  const flight = plan.flight
  if (t <= flight.t0) return { ball: inHand(t), offense: route, defense: before, qbDown: false }
  const reacting = (k: number) => reactAt(snap, k, flight, t)
  if (t <= plan.tc) {
    return { ball: onFlight(flight, t), offense: route, defense: reacting, qbDown: false }
  }

  if (plan.kind === 'complete') {
    const u = ease((t - plan.tc) / plan.run)
    const carrier = u >= 1 ? plan.end : lerp(flight.to, plan.end, u)
    const offense = (i: number) => (i === flight.target ? carrier : route(i))
    const tackler = plan.tackler
    const stop = { x: plan.end.x, d: plan.end.d - (plan.td ? 3 : 0.8) }
    const from = tackler == null ? null : reactAt(snap, tackler, flight, plan.tc)
    const defense = (k: number) =>
      k === tackler && from != null ? lerp(from, stop, u) : reacting(k)
    return { ball: { at: carrier, h: 2 }, offense, defense, qbDown: false }
  }

  if (plan.kind === 'pick') {
    const u = ease((t - plan.tc) / RETURN_TIME)
    const runner = u >= 1 ? plan.back : lerp(plan.spot, plan.back, u)
    const defense = (k: number) => (k === plan.by ? runner : reacting(k))
    return { ball: { at: runner, h: 2 }, offense: route, defense, qbDown: false }
  }

  const u = Math.min(1, (t - plan.tc) / LOOSE_TIME)
  const ball = {
    at: lerp(plan.spot, plan.land, u),
    // A small pop off the hand, then down to the turf.
    h: u >= 1 ? 0 : plan.h0 * (1 - u) + 2 * u * (1 - u),
  }
  return { ball, offense: route, defense: reacting, qbDown: false }
}

/**
 * When the play is decided: the ball reaches its man or his defender, a throwaway lands, or
 * the rush gets home. The stamp, the sound and the burst on the field all key off this.
 */
export function decidedAt(snap: Snap, grade: Grade): number {
  const plan = planOf(snap, grade)
  switch (plan.kind) {
    case 'complete':
    case 'pick':
    case 'loose':
      return plan.tc
    case 'away':
      return plan.at + plan.T
    case 'sack':
      return plan.at
  }
}
