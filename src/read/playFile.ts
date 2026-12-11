import { compilePlay } from '../play/compile'
import type { BallSegment, CompiledPlay, PlayFile, PlayerTrack, Waypoint } from '../play/types'
import type { Point } from './offense'
import { defenderSpeed, simAt, type SnapSim } from './sim'
import type { ThrowResult } from './throw'

/**
 * Turns a simulated snap into a play the 3D field can show. Before the throw everyone
 * runs the snap as simulated. After the throw the target runs to the catch, the closest
 * defender breaks on the ball, the rest rally to it, and the ball does what the throw did.
 */

const STEP = 0.1
const SNAP_FLIGHT = 0.3
/** How long a defender backpedals facing the QB before he turns and runs. */
const PEDAL = 0.6

function round(value: number): number {
  return Math.round(value * 1000) / 1000
}

function face(sim: SnapSim, i: number, t: number): number | undefined {
  const position = sim.positions[i]
  if (sim.teams[i] === 'offense') {
    if (position === 'QB' || position === 'LT' || position === 'LG' || position === 'C') return 0
    if (position === 'RG' || position === 'RT') return 0
    return undefined
  }
  const role = sim.roles[i]
  if (role?.kind === 'rush' || role?.kind === 'blitz') return undefined
  return t <= PEDAL ? 180 : undefined
}

function track(
  sim: SnapSim,
  i: number,
  points: { t: number; x: number; y: number }[],
): PlayerTrack {
  const waypoints: Waypoint[] = points.map((p) => {
    const f = face(sim, i, p.t)
    return {
      t: round(p.t),
      x: round(p.x),
      y: round(p.y),
      interp: 'linear',
      ...(f == null ? {} : { face: f }),
    }
  })
  return {
    id: sim.ids[i] ?? `p${i}`,
    team: sim.teams[i] ?? 'offense',
    position: sim.positions[i] ?? 'WR',
    jersey: sim.jerseys[i] ?? 0,
    waypoints,
  }
}

function times(duration: number): number[] {
  const out: number[] = []
  for (let t = 0; t < duration - 1e-6; t += STEP) out.push(t)
  out.push(duration)
  return out
}

function meta(sim: SnapSim, duration: number, id: string): PlayFile['meta'] {
  return {
    id,
    name: sim.name,
    offenseFormation: sim.formation,
    lineOfScrimmageX: sim.losX,
    ballY: sim.ballY,
    duration: round(duration),
    offenseDirection: '+x',
  }
}

function snapSegments(sim: SnapSim): BallSegment[] {
  const qb = sim.ids[sim.qb] ?? 'qb'
  const center = sim.ids[sim.positions.indexOf('C')]
  if (center == null) return [{ kind: 'carried', t0: 0, t1: SNAP_FLIGHT, carrier: qb }]
  return [{ kind: 'flight', t0: 0, t1: SNAP_FLIGHT, from: center, to: qb, apex: 0.3 }]
}

/** The snap before any throw: the ball stays with the QB until the rush gets home. */
export function snapPlayFile(sim: SnapSim, id: string): PlayFile {
  const duration = sim.pressureT + 0.4
  const at: Point = { x: 0, y: 0 }
  const players = sim.ids.map((_, i) =>
    track(
      sim,
      i,
      times(duration).map((t) => ({ t, ...simAt(sim, i, t, at) })),
    ),
  )
  const qb = sim.ids[sim.qb] ?? 'qb'
  return {
    schemaVersion: 1,
    meta: meta(sim, duration, id),
    players,
    ball: {
      segments: [
        ...snapSegments(sim),
        { kind: 'carried', t0: SNAP_FLIGHT, t1: round(duration), carrier: qb },
      ],
    },
  }
}

/** Runs everyone from the throw on, with the catch, the break on the ball and the rally. */
export function throwPlayFile(sim: SnapSim, result: ThrowResult, id: string): PlayFile {
  const T = result.throwT
  const catchT = result.catchT
  const complete = result.outcome === 'complete'
  const picked = result.outcome === 'interception'
  const yac = complete ? Math.max(0, result.yards - Math.round(result.catch.x - sim.losX)) : 0
  const runTime = complete ? Math.max(0.7, yac / 6.5 + 0.4) : picked ? 1.2 : 0.35
  const duration = Math.max(catchT + runTime, T + 0.6)
  const grid = times(duration)
  const at: Point = { x: 0, y: 0 }

  // The ball carrier after the catch, if anyone has it.
  const carrier = complete ? result.target : picked ? result.defender : -1
  const runDir = complete ? 1 : -1

  // The carrier's own path first: everyone else rallies to it.
  const carrierAt = (t: number, out: Point): Point => {
    if (carrier < 0) return out
    if (t <= catchT) {
      if (carrier === result.target) return simAt(sim, carrier, t, out)
      out.x = result.catch.x
      out.y = result.catch.y
      return out
    }
    const run = complete ? yac : 4
    const u = Math.min(1, (t - catchT) / Math.max(0.3, runTime - 0.2))
    out.x = result.catch.x + runDir * run * (1 - (1 - u) * (1 - u))
    out.y = result.catch.y
    return out
  }

  const ballSpot = (t: number, out: Point): Point => {
    if (t <= catchT || carrier < 0) {
      out.x = result.catch.x
      out.y = result.catch.y
      return out
    }
    return carrierAt(t, out)
  }

  const players = sim.ids.map((_, i) => {
    const points: { t: number; x: number; y: number }[] = []
    const role = sim.roles[i]
    const isDefense = sim.teams[i] === 'defense'
    const rusher = role?.kind === 'rush' || role?.kind === 'blitz'
    const react = role?.kind === 'man' ? 0.42 : 0.3
    let px = 0
    let py = 0
    let prevT = 0
    for (const t of grid) {
      if (t <= T || (!isDefense && i !== carrier && i !== result.target) || (isDefense && rusher)) {
        simAt(sim, i, t, at)
      } else if (i === carrier || (i === result.target && !complete)) {
        if (i === result.target && t <= catchT) simAt(sim, i, t, at)
        else if (i === carrier) carrierAt(t, at)
        else {
          // A receiver who didn't get the ball slows up where it came down.
          simAt(sim, i, Math.min(t, catchT + 0.2), at)
        }
      } else if (isDefense && t >= T + react) {
        // Break on the ball: the closest man at full speed, the rest at a rally.
        const speed = defenderSpeed(sim.positions[i] ?? 'S') * (i === result.defender ? 0.95 : 0.8)
        const goal = ballSpot(t, { x: 0, y: 0 })
        const dx = goal.x - px
        const dy = goal.y - py
        const dist = Math.hypot(dx, dy)
        const step = speed * (t - prevT)
        const stop = i === result.defender ? 0.4 : 1.2
        if (dist > stop) {
          const move = Math.min(step, dist - stop)
          at.x = px + (dx / dist) * move
          at.y = py + (dy / dist) * move
        } else {
          at.x = px
          at.y = py
        }
      } else {
        simAt(sim, i, t, at)
      }
      points.push({ t, x: at.x, y: at.y })
      px = at.x
      py = at.y
      prevT = t
    }
    return track(sim, i, points)
  })

  const qb = sim.ids[sim.qb] ?? 'qb'
  const target = sim.ids[result.target] ?? qb
  const defender = sim.ids[result.defender] ?? target
  const landing = picked || (!complete && result.defender >= 0) ? defender : target
  const segments: BallSegment[] = [
    ...snapSegments(sim),
    { kind: 'carried', t0: SNAP_FLIGHT, t1: round(T), carrier: qb },
    {
      kind: 'flight',
      t0: round(T),
      t1: round(catchT),
      from: qb,
      to: landing,
      apex: Math.min(9, 1.5 + (catchT - T) * 3),
    },
    { kind: 'carried', t0: round(catchT), t1: round(duration), carrier: landing },
  ]
  return {
    schemaVersion: 1,
    meta: meta(sim, duration, id),
    players,
    ball: { segments },
  }
}

export function compileSnap(sim: SnapSim, id: string): CompiledPlay {
  return compilePlay(snapPlayFile(sim, id))
}

export function compileThrow(sim: SnapSim, result: ThrowResult, id: string): CompiledPlay {
  return compilePlay(throwPlayFile(sim, result, id))
}
