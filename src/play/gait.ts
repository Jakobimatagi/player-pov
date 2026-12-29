import { samplePlayer } from './sample'
import type { CompiledPlay, PlayerPose } from './types'

/**
 * How every player is running, tabled once per play. Legs, arms and the POV head bob read it
 * by play time, so a scrub, a slow-motion replay and a normal play-through all show the same
 * stride at the same moment.
 */
export interface Gait {
  /** Play time of the first sample. */
  t0: number
  samples: number
  count: number
  /** Stride phase in radians: two steps per turn. It grows with distance, never with the clock. */
  phase: Float32Array
  /** Speed in yd/s, smoothed over about a quarter second so a hard cut eases. */
  speed: Float32Array
  vx: Float32Array
  vy: Float32Array
  /** Turn rate of the player's facing, rad/s, smoothed the same way. Left is positive. */
  turn: Float32Array
  /** Yards covered since the start. */
  moved: Float32Array
}

export interface GaitSample {
  phase: number
  speed: number
  vx: number
  vy: number
  turn: number
  moved: number
}

const RATE = 30
const SMOOTH = 4
const TWO_PI = Math.PI * 2

/** Yards per two steps. A jog takes short strides, a sprint about 2.8 yd. */
export function strideLength(speed: number): number {
  return 1 + 0.21 * Math.max(0, speed)
}

function smooth(from: Float32Array, start: number, n: number, to: Float32Array): void {
  for (let k = 0; k < n; k += 1) {
    let sum = 0
    let weight = 0
    for (let j = -SMOOTH; j <= SMOOTH; j += 1) {
      const at = Math.min(n - 1, Math.max(0, k + j))
      const w = SMOOTH + 1 - Math.abs(j)
      sum += (from[start + at] ?? 0) * w
      weight += w
    }
    to[start + k] = sum / weight
  }
}

export function buildGait(play: CompiledPlay): Gait {
  let t0 = Infinity
  for (let i = 0; i < play.wpT.length; i += 1) t0 = Math.min(t0, play.wpT[i] ?? 0)
  if (!Number.isFinite(t0)) t0 = 0
  const samples = Math.max(2, Math.ceil((play.meta.duration - t0) * RATE) + 1)
  const size = samples * play.count
  // The sampler keeps facing and segment cursors on the play. Work on copies of both.
  const own: CompiledPlay = {
    ...play,
    facingState: play.facingState.slice(),
    segmentCursor: play.segmentCursor.slice(),
  }
  const pose: PlayerPose = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, speed: 0 }
  const rawX = new Float32Array(size)
  const rawY = new Float32Array(size)
  const rawTurn = new Float32Array(size)
  const gait: Gait = {
    t0,
    samples,
    count: play.count,
    phase: new Float32Array(size),
    speed: new Float32Array(size),
    vx: new Float32Array(size),
    vy: new Float32Array(size),
    turn: new Float32Array(size),
    moved: new Float32Array(size),
  }
  const dt = 1 / RATE
  for (let i = 0; i < play.count; i += 1) {
    const start = i * samples
    let lastHeading = 0
    for (let k = 0; k < samples; k += 1) {
      samplePlayer(own, i, t0 + k * dt, k === 0 ? 1 : dt, pose)
      rawX[start + k] = pose.vx
      rawY[start + k] = pose.vy
      let delta = k === 0 ? 0 : (pose.heading - lastHeading) % TWO_PI
      if (delta > Math.PI) delta -= TWO_PI
      else if (delta < -Math.PI) delta += TWO_PI
      rawTurn[start + k] = delta / dt
      lastHeading = pose.heading
    }
    smooth(rawX, start, samples, gait.vx)
    smooth(rawY, start, samples, gait.vy)
    smooth(rawTurn, start, samples, gait.turn)
    // Start each player on a different foot, so a line of players never marches in step.
    let phase = (i * 2.399) % TWO_PI
    let moved = 0
    for (let k = 0; k < samples; k += 1) {
      const at = start + k
      const speed = Math.hypot(gait.vx[at] ?? 0, gait.vy[at] ?? 0)
      gait.speed[at] = speed
      gait.phase[at] = phase
      gait.moved[at] = moved
      phase += ((speed * dt) / strideLength(speed)) * TWO_PI
      moved += speed * dt
    }
  }
  return gait
}

const cache = new WeakMap<CompiledPlay, Gait>()

/** The play's gait, built the first time anyone asks. */
export function gaitOf(play: CompiledPlay): Gait {
  let gait = cache.get(play)
  if (gait == null) {
    gait = buildGait(play)
    cache.set(play, gait)
  }
  return gait
}

/** Writes player i's gait at t into out. No allocation. */
export function sampleGait(gait: Gait, i: number, t: number, out: GaitSample): GaitSample {
  const last = gait.samples - 1
  const at = Math.min(last, Math.max(0, (t - gait.t0) * RATE))
  const k = Math.min(last - 1, Math.floor(at))
  const u = at - k
  const a = i * gait.samples + k
  const mix = (arr: Float32Array) => {
    const from = arr[a] ?? 0
    return from + ((arr[a + 1] ?? 0) - from) * u
  }
  out.phase = mix(gait.phase)
  out.speed = mix(gait.speed)
  out.vx = mix(gait.vx)
  out.vy = mix(gait.vy)
  out.turn = mix(gait.turn)
  out.moved = mix(gait.moved)
  return out
}
