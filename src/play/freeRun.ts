import { FIELD_LENGTH, FIELD_WIDTH } from './coords'
import { lerpAngle, wrapAngle } from './facing'
import { gaitOf, sampleGait, strideLength, type GaitSample } from './gait'
import { samplePlayer } from './sample'
import type { BallPose, CompiledPlay, PlayerPose, Position } from './types'

/**
 * One player run by hand. The other 21 stay on the drawn play. His run is written down by
 * play time, so a rewind takes him back along it and a replay from any camera shows it again.
 */

export interface RunSample {
  t: number
  x: number
  y: number
  vx: number
  vy: number
  heading: number
  /** rad/s, left is positive. */
  turn: number
  phase: number
  moved: number
}

export interface FreeRun {
  play: CompiledPlay | null
  /** Player being run, or -1. */
  index: number
  samples: RunSample[]
  /** He was moved with the play stopped, and may still be slowing down. */
  strolling: boolean
}

/** What the stick asks for. Angles are counterclockwise from above, like headings. */
export interface Steer {
  /** 0 to 1. 0 is let go. */
  power: number
  angle: number
  /** `body` angles are from where he faces (POV). `field` angles are field headings. */
  frame: 'body' | 'field'
}

export const freeRun: FreeRun = { play: null, index: -1, samples: [], strolling: false }

export function clearRun(): void {
  freeRun.play = null
  freeRun.index = -1
  freeRun.samples.length = 0
  freeRun.strolling = false
}

const TWO_PI = Math.PI * 2
/** Longest step the run is worked out in, in seconds. */
const STEP = 1 / 60
/** Closest a player gets to the sideline or the end line, in yards. */
const EDGE = 0.4
const SPEED_UP = 8.5
const SLOW_DOWN = 13
/** Sideways grip in yd/s². It is what makes a sprinter turn wide and a walker turn on the spot. */
const GRIP = 12
const TURN_MAX = 4
const TURN_TAU = 0.07

/** Top speed in yd/s for a good high school player at each spot. 9 yd/s is about 18 mph. */
const TOP_SPEED: Record<Position, number> = {
  QB: 7.8,
  RB: 8.8,
  FB: 7.8,
  WR: 9,
  TE: 7.8,
  LT: 6.4,
  LG: 6.4,
  C: 6.4,
  RG: 6.4,
  RT: 6.4,
  DE: 7.4,
  DT: 6.4,
  NT: 6.2,
  LB: 8,
  CB: 9,
  S: 8.8,
}

export function topSpeed(position: Position): number {
  return TOP_SPEED[position]
}

function mix(a: number, b: number, u: number): number {
  return a + (b - a) * u
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

/** Share of top speed by how far off straight ahead he moves: a shuffle or backpedal is slower. */
export function speedShare(off: number): number {
  const a = Math.abs(off)
  const straight = Math.PI / 5
  const side = Math.PI / 2
  if (a <= straight) return 1
  if (a <= side) return mix(1, 0.55, (a - straight) / (side - straight))
  return mix(0.55, 0.62, (a - side) / side)
}

/**
 * How hard the stick turns him, -1 to 1. Forward and to a side curves the run. Straight back
 * does not turn him at all, so a safety can backpedal with his eyes on the quarterback.
 */
export function steerShare(off: number): number {
  const a = Math.abs(off)
  const side = Math.PI / 2
  const share = a <= side ? a / side : Math.max(0, 1 - (a - side) / (Math.PI / 4))
  return off < 0 ? -share : share
}

/** Moves one step of `dt` seconds. Pure: `from` is not changed. */
export function stepRun(from: RunSample, steer: Steer, top: number, dt: number): RunSample {
  const speed = Math.hypot(from.vx, from.vy)
  const grip = Math.min(TURN_MAX, GRIP / Math.max(speed, 1))
  let wantTurn = 0
  let goX = 0
  let goY = 0
  if (steer.power > 0) {
    if (steer.frame === 'body') {
      wantTurn = steerShare(steer.angle) * steer.power * grip
      const pace = top * steer.power * speedShare(steer.angle)
      goX = Math.cos(from.heading + steer.angle) * pace
      goY = Math.sin(from.heading + steer.angle) * pace
    } else {
      const off = wrapAngle(steer.angle - from.heading)
      wantTurn = clamp(off * 9, -1.6 * grip, 1.6 * grip)
      const pace = top * steer.power * speedShare(off)
      goX = Math.cos(steer.angle) * pace
      goY = Math.sin(steer.angle) * pace
    }
  }
  const turn = mix(from.turn, wantTurn, 1 - Math.exp(-dt / TURN_TAU))
  const heading = wrapAngle(from.heading + turn * dt)

  const dvx = goX - from.vx
  const dvy = goY - from.vy
  const change = Math.hypot(dvx, dvy)
  const faster = Math.hypot(goX, goY) > speed
  // The last bit of speed comes slowest.
  const rate = (faster ? SPEED_UP * (1.2 - 0.6 * Math.min(1, speed / top)) : SLOW_DOWN) * dt
  const share = change <= rate ? 1 : rate / change
  let vx = from.vx + dvx * share
  let vy = from.vy + dvy * share
  let x = from.x + vx * dt
  let y = from.y + vy * dt
  const inX = clamp(x, EDGE, FIELD_LENGTH - EDGE)
  const inY = clamp(y, EDGE, FIELD_WIDTH - EDGE)
  if (inX !== x) {
    x = inX
    vx = 0
  }
  if (inY !== y) {
    y = inY
    vy = 0
  }
  const pace = Math.hypot(vx, vy)
  return {
    t: from.t + dt,
    x,
    y,
    vx,
    vy,
    heading,
    turn,
    phase: from.phase + ((pace * dt) / strideLength(pace)) * TWO_PI,
    moved: from.moved + pace * dt,
  }
}

const drawnPose: PlayerPose = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, speed: 0 }
const drawnGait: GaitSample = { phase: 0, speed: 0, vx: 0, vy: 0, turn: 0, moved: 0 }

/** The sampler keeps its place on the play it reads. This copy keeps ours out of the scene's. */
const copies = new WeakMap<CompiledPlay, CompiledPlay>()
function ownCopy(play: CompiledPlay): CompiledPlay {
  let own = copies.get(play)
  if (own == null) {
    own = {
      ...play,
      facingState: play.facingState.slice(),
      segmentCursor: play.segmentCursor.slice(),
    }
    copies.set(play, own)
  }
  return own
}

/** Take a player over at time t, from exactly where the drawn play has him. */
export function beginRun(
  play: CompiledPlay,
  index: number,
  t: number,
  heading?: number,
  run: FreeRun = freeRun,
): void {
  const pose = samplePlayer(ownCopy(play), index, t, 1, drawnPose)
  const gait = sampleGait(gaitOf(play), index, t, drawnGait)
  run.play = play
  run.index = index
  run.strolling = false
  run.samples.length = 0
  run.samples.push({
    t,
    x: pose.x,
    y: pose.y,
    vx: pose.vx,
    vy: pose.vy,
    heading: heading ?? pose.heading,
    turn: gait.turn,
    phase: gait.phase,
    moved: gait.moved,
  })
}

function lastSample(run: FreeRun): RunSample | undefined {
  return run.samples[run.samples.length - 1]
}

const cursor = { run: null as FreeRun | null, at: 0 }

/** Index of the last sample at or before t. */
function findSample(run: FreeRun, t: number): number {
  const { samples } = run
  let k = cursor.run === run ? clamp(cursor.at, 0, samples.length - 1) : 0
  while (k > 0 && (samples[k]?.t ?? 0) > t) k -= 1
  while (k < samples.length - 1 && (samples[k + 1]?.t ?? Infinity) <= t) k += 1
  cursor.run = run
  cursor.at = k
  return k
}

/** The run covers this player at this time. Before he was taken over he is on the drawn play. */
export function isRunning(
  play: CompiledPlay,
  index: number,
  t: number,
  run: FreeRun = freeRun,
): boolean {
  return run.play === play && run.index === index && t >= (run.samples[0]?.t ?? Infinity) - 1e-6
}

/** Where the run has him at t. After its last sample he stands there. Writes into out. */
export function sampleRun(run: FreeRun, t: number, out: RunSample): RunSample {
  const k = findSample(run, t)
  const a = run.samples[k]
  if (a == null) return out
  const b = run.samples[k + 1]
  if (b == null || b.t <= a.t) return Object.assign(out, a)
  const u = clamp((t - a.t) / (b.t - a.t), 0, 1)
  out.t = t
  out.x = mix(a.x, b.x, u)
  out.y = mix(a.y, b.y, u)
  out.vx = mix(a.vx, b.vx, u)
  out.vy = mix(a.vy, b.vy, u)
  out.heading = lerpAngle(a.heading, b.heading, u)
  out.turn = mix(a.turn, b.turn, u)
  out.phase = mix(a.phase, b.phase, u)
  out.moved = mix(a.moved, b.moved, u)
  return out
}

export function createSample(): RunSample {
  return { t: 0, x: 0, y: 0, vx: 0, vy: 0, heading: 0, turn: 0, phase: 0, moved: 0 }
}

/** Forget everything after t, so new steering starts from there. */
function cutAt(run: FreeRun, t: number): void {
  const at = sampleRun(run, t, createSample())
  while (run.samples.length > 0 && (lastSample(run)?.t ?? 0) >= t - 1e-6) run.samples.pop()
  run.samples.push({ ...at, t })
}

const LET_GO: Steer = { power: 0, angle: 0, frame: 'body' }

function extend(run: FreeRun, to: number, steer: Steer, top: number): void {
  let from = lastSample(run)
  while (from != null && to - from.t > 1e-6) {
    const left = to - from.t
    const steps = Math.max(1, Math.ceil(left / STEP - 1e-6))
    from = stepRun(from, steer, top, left / steps)
    if (steps === 1) from.t = to
    run.samples.push(from)
  }
}

export interface RunFrame {
  play: CompiledPlay
  /** Who the stick moves. */
  index: number
  /** Play time last frame and now. */
  fromT: number
  t: number
  /** Wall time since last frame, for moving him while the play is stopped. */
  dt: number
  /** Facing on screen now, so taking over never snaps the view. */
  heading?: number
}

/**
 * One frame of the hand-run player. Pushing the stick takes the player over, and doing it
 * after a rewind replaces the rest of the old run. Letting go lets him slow to a stop. A
 * rewind only reads.
 */
export function driveRun(frame: RunFrame, steer: Steer, run: FreeRun = freeRun): void {
  const { play, index, t, fromT, dt } = frame
  if (run.play != null && run.play !== play) {
    run.play = null
    run.index = -1
    run.samples.length = 0
  }
  const rewinding = t < fromT - 1e-6
  const running = t > fromT + 1e-6
  if (rewinding) {
    run.strolling = false
    return
  }
  const top = topSpeed(play.positions[index] ?? 'WR')
  if (steer.power > 0) {
    if (!isRunning(play, index, fromT, run)) beginRun(play, index, fromT, frame.heading, run)
    if (running) {
      run.strolling = false
      cutAt(run, fromT)
      extend(run, t, steer, top)
      return
    }
    cutAt(run, t)
    const from = lastSample(run)
    if (!run.strolling && from != null) {
      // He was frozen in mid-stride. He sets off from a stand, not with the speed he had.
      from.vx = 0
      from.vy = 0
      from.turn = 0
    }
    stroll(run, t, dt, steer, top)
    run.strolling = true
    return
  }
  if (run.play == null) return
  if (running) {
    run.strolling = false
    // Time he has not run yet: he pulls up.
    extend(run, t, LET_GO, topSpeed(play.positions[run.index] ?? 'WR'))
    return
  }
  if (run.strolling) stroll(run, t, dt, LET_GO, top)
}

/** The play is stopped: he moves, the clock does not. */
function stroll(run: FreeRun, t: number, dt: number, steer: Steer, top: number): void {
  const at = lastSample(run)
  if (at == null || dt <= 0) return
  let next = at
  const steps = Math.max(1, Math.ceil(dt / STEP - 1e-6))
  for (let k = 0; k < steps; k += 1) next = stepRun(next, steer, top, dt / steps)
  next.t = t
  run.samples[run.samples.length - 1] = next
  if (steer.power === 0 && Math.hypot(next.vx, next.vy) < 0.01) run.strolling = false
}

const held = createSample()

/** Puts the hand-run player's pose over the drawn one. */
export function poseRun(
  play: CompiledPlay,
  index: number,
  t: number,
  pose: PlayerPose,
  run: FreeRun = freeRun,
): void {
  if (!isRunning(play, index, t, run)) return
  sampleRun(run, t, held)
  pose.x = held.x
  pose.y = held.y
  pose.vx = held.vx
  pose.vy = held.vy
  pose.speed = Math.hypot(held.vx, held.vy)
  pose.heading = held.heading
}

/** Puts his real stride over the drawn one, so legs and head bob follow his real speed. */
export function gaitRun(
  play: CompiledPlay,
  index: number,
  t: number,
  gait: GaitSample,
  run: FreeRun = freeRun,
): void {
  if (!isRunning(play, index, t, run)) return
  sampleRun(run, t, held)
  gait.phase = held.phase
  gait.speed = Math.hypot(held.vx, held.vy)
  gait.vx = held.vx
  gait.vy = held.vy
  gait.turn = held.turn
  gait.moved = held.moved
}

/** Farthest a hand-run player can be from a pass and still catch it, in yards. */
export const CATCH_REACH = 1.8
/** Farthest apart two players can be and still hand the ball off. */
const HANDOFF_REACH = 2.5
const HAND_FORWARD = 0.35
const HAND_UP = 1.1
/** Height of a ball lying on the turf. */
const TURF = 0.13
const FALL = 5.35
/** Share of its speed a missed pass keeps while it drops. */
const SKID = 0.35

const spot = createSample()

function spotAt(play: CompiledPlay, index: number, t: number, run: FreeRun): RunSample {
  if (isRunning(play, index, t, run)) return sampleRun(run, t, spot)
  const pose = samplePlayer(ownCopy(play), index, t, 1, drawnPose)
  spot.x = pose.x
  spot.y = pose.y
  spot.vx = pose.vx
  spot.vy = pose.vy
  spot.heading = pose.heading
  return spot
}

/**
 * The ball when a player has left his drawn path. Every throw still leaves at its drawn time
 * for its drawn spot: a hand-run receiver has to be there to catch it, and a hand-run passer
 * throws from where he is. The snap follows him. Returns false, and leaves `out` alone, when
 * no one has been taken over by t.
 */
export function ballRun(
  play: CompiledPlay,
  t: number,
  out: BallPose,
  run: FreeRun = freeRun,
): boolean {
  if (run.play !== play || run.index < 0 || !isRunning(play, run.index, t, run)) return false
  const me = run.index
  const { ball } = play
  let holder = ball.from[0] ?? -1
  for (let k = 0; k < ball.count; k += 1) {
    const t0 = ball.t0[k] ?? 0
    const t1 = ball.t1[k] ?? 0
    if (k > 0 && t < t0) break
    const from = ball.from[k] ?? -1
    if (ball.kind[k] === 0) {
      if (from === holder) continue
      if (from === me || holder === me) {
        const a = spotAt(play, from, t0, run)
        const ax = a.x
        const ay = a.y
        const b = spotAt(play, holder, t0, run)
        // Too far apart to hand it off: whoever has it keeps it.
        if (Math.hypot(ax - b.x, ay - b.y) > HANDOFF_REACH) continue
      }
      holder = from
      continue
    }
    if (from !== holder) continue
    const to = ball.to[k] ?? -1
    const snap = play.positions[from] === 'C'
    const span = Math.max(1e-3, t1 - t0)
    let x0 = ball.x0[k] ?? 0
    let y0 = ball.y0[k] ?? 0
    const z0 = ball.z0[k] ?? 0
    if (from === me && isRunning(play, me, t0, run)) {
      const s = sampleRun(run, t0, spot)
      x0 = s.x + Math.cos(s.heading) * HAND_FORWARD
      y0 = s.y + Math.sin(s.heading) * HAND_FORWARD
    }
    let x1 = ball.x1[k] ?? 0
    let y1 = ball.y1[k] ?? 0
    const z1 = ball.z1[k] ?? 0
    let caught = true
    if (to === me) {
      const at = Math.min(t, t1)
      if (isRunning(play, me, at, run)) {
        const s = sampleRun(run, at, spot)
        if (snap) {
          x1 = s.x + Math.cos(s.heading) * HAND_FORWARD
          y1 = s.y + Math.sin(s.heading) * HAND_FORWARD
        } else caught = Math.hypot(s.x - x1, s.y - y1) <= CATCH_REACH
      }
    }
    if (t < t1) {
      const u = (t - t0) / span
      const apex = ball.apex[k] ?? 0
      out.x = mix(x0, x1, u)
      out.y = mix(y0, y1, u)
      out.z = mix(z0, z1, u) + 4 * apex * u * (1 - u)
      out.vx = (x1 - x0) / span
      out.vy = (y1 - y0) / span
      out.vz = (z1 - z0 + 4 * apex * (1 - 2 * u)) / span
      out.carrierIndex = -1
      return true
    }
    if (!caught) {
      const fell = Math.sqrt(Math.max(0, z1 - TURF) / FALL)
      const since = Math.min(t - t1, fell)
      const vx = ((x1 - x0) / span) * SKID
      const vy = ((y1 - y0) / span) * SKID
      const down = since >= fell
      out.x = x1 + vx * since
      out.y = y1 + vy * since
      out.z = Math.max(TURF, z1 - FALL * since * since)
      out.vx = down ? 0 : vx
      out.vy = down ? 0 : vy
      out.vz = down ? 0 : -2 * FALL * since
      out.carrierIndex = -1
      return true
    }
    holder = to
  }
  if (holder < 0) return false
  const s = spotAt(play, holder, t, run)
  out.x = s.x + Math.cos(s.heading) * HAND_FORWARD
  out.y = s.y + Math.sin(s.heading) * HAND_FORWARD
  out.z = HAND_UP
  out.vx = s.vx
  out.vy = s.vy
  out.vz = 0
  out.carrierIndex = holder
  return true
}
