import type { GaitSample } from '../play/gait'
import type { CompiledPlay, Position } from '../play/types'
import { JOINT } from './athleteMesh'

/** Floats per player: body, left leg, right leg, left arm, right arm (see `athleteRig.ts`). */
export const POSE_SIZE = 20

const THIGH = JOINT.hipY - JOINT.kneeY
const SHIN = JOINT.kneeY - JOINT.ankleY
const SOLE = JOINT.ankleY
const HIP = JOINT.hipY

type Stance = 'snap' | 'line' | 'backer' | 'gun' | 'back' | 'split' | 'cover'

const STANCE: Record<Position, Stance> = {
  LT: 'line',
  LG: 'line',
  C: 'snap',
  RG: 'line',
  RT: 'line',
  TE: 'line',
  DE: 'line',
  DT: 'line',
  NT: 'line',
  LB: 'backer',
  QB: 'gun',
  RB: 'back',
  FB: 'back',
  WR: 'split',
  CB: 'cover',
  S: 'cover',
}

/** Lean, both thighs, both knees, spread, then the arms: shoulder, spread, elbow, turned in. */
type StancePose = readonly [
  lean: number,
  thighL: number,
  thighR: number,
  kneeL: number,
  kneeR: number,
  spread: number,
  shoulder: number,
  armOut: number,
  elbow: number,
  armIn: number,
]

const STANCES: Record<Stance, StancePose> = {
  // Two-point, chest up: a three-point stance would hide the jersey numbers coaches read.
  line: [0.52, 0.92, 0.72, 1.35, 1.25, 0.22, 0.75, 0.12, 0.95, 0.35],
  // Bent to the ball, back flat enough for the QB to read the number on it.
  snap: [0.8, 1.2, 1.2, 1.75, 1.75, 0.24, 0.98, 0.0, 0.12, 0.3],
  backer: [0.4, 0.62, 0.62, 0.95, 0.95, 0.2, 0.55, 0.18, 0.85, 0.3],
  gun: [0.14, 0.3, 0.24, 0.42, 0.42, 0.14, 0.42, 0.06, 1.05, 0.42],
  back: [0.42, 0.55, 0.55, 0.85, 0.85, 0.14, 0.72, 0.14, 0.42, 0.1],
  split: [0.3, 0.62, -0.18, 0.62, 0.5, 0.05, 0.25, 0.08, 1.1, 0.2],
  cover: [0.26, 0.5, 0.32, 0.72, 0.66, 0.13, 0.3, 0.12, 1.0, 0.25],
}

/** Width and depth against height: a lineman is a bigger man than a corner. */
export function build(position: Position): number {
  if (STANCE[position] === 'line' || STANCE[position] === 'snap') {
    return position === 'TE' || position === 'DE' ? 1.06 : 1.14
  }
  return position === 'LB' ? 1.05 : position === 'WR' || position === 'CB' ? 0.95 : 1
}

const rising: number[] = [...STANCES.snap]

function centerStance(up: number): StancePose {
  for (let k = 0; k < rising.length; k += 1) {
    rising[k] = mix(STANCES.snap[k] ?? 0, STANCES.line[k] ?? 0, up)
  }
  return rising as unknown as StancePose
}

const LINEMEN = new Set<Position>(['LT', 'LG', 'C', 'RG', 'RT', 'TE', 'DE', 'DT', 'NT', 'LB'])

export interface PoseInput {
  position: Position
  gait: GaitSample
  heading: number
  /** 0 to 1: the center comes up from the ball once it is gone. */
  snapped: number
  /** 0 to 1: hands on an opponent. */
  engaged: number
  /** 0 to 1 for each: holding the ball, reaching for it, and where a throw is. */
  carry: number
  reach: number
  /** -1 when not throwing. 0 to 1 cocks the arm, 1 to 2 throws and follows through. */
  throwing: number
}

export function createPoseInput(): PoseInput {
  return {
    position: 'QB',
    gait: { phase: 0, speed: 0, vx: 0, vy: 0, turn: 0, moved: 0 },
    heading: 0,
    snapped: 0,
    engaged: 0,
    carry: 0,
    reach: 0,
    throwing: -1,
  }
}

function smoothstep(a: number, b: number, v: number): number {
  const u = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return u * u * (3 - 2 * u)
}

function mix(a: number, b: number, u: number): number {
  return a + (b - a) * u
}

/** Blocks only count between a lineman or linebacker and the nearest player across from him. */
export function engagement(position: Position, distance: number, moved: number): number {
  if (!LINEMEN.has(position)) return 0
  return (1 - smoothstep(1.05, 1.75, distance)) * smoothstep(0.02, 0.25, moved)
}

const BALL_REACH = 0.4
export const BALL_COCK = 0.45
const BALL_FOLLOW = 0.4

/** Fills carry, reach and throwing for player i at t from the ball track. */
export function ballHands(play: CompiledPlay, i: number, t: number, out: PoseInput): void {
  out.carry = 0
  out.reach = 0
  out.throwing = -1
  const ball = play.ball
  const snapAt = ball.count > 0 && ball.kind[0] === 0 ? (ball.t1[0] ?? 0) : 0
  out.snapped = smoothstep(snapAt, snapAt + 0.35, t)
  for (let k = 0; k < ball.count; k += 1) {
    const t0 = ball.t0[k] ?? 0
    const t1 = ball.t1[k] ?? 0
    if (ball.kind[k] === 0) {
      // Over the ball, the center's stance already has his hand on it.
      if (ball.from[k] !== i || (k === 0 && play.positions[i] === 'C')) continue
      const starts = k === 0 ? 1 : smoothstep(t0 - 0.05, t0 + 0.1, t)
      const last = k === ball.count - 1
      const ends = last ? 1 : 1 - smoothstep(t1 - 0.05, t1 + 0.05, t)
      out.carry = Math.max(out.carry, Math.min(starts, ends))
      continue
    }
    if (ball.to[k] === i) {
      const up = smoothstep(t1 - BALL_REACH, t1 - 0.1, t) * (1 - smoothstep(t1, t1 + 0.2, t))
      out.reach = Math.max(out.reach, up)
    }
    // The first flight is the snap: the center's hands stay down.
    if (ball.from[k] === i && play.positions[i] !== 'C') {
      if (t >= t0 - BALL_COCK && t < t0) out.throwing = (t - (t0 - BALL_COCK)) / BALL_COCK
      else if (t >= t0 && t < t0 + BALL_FOLLOW) out.throwing = 1 + (t - t0) / BALL_FOLLOW
    }
  }
}

/** How low a foot hangs under the hip, so the hips can sit exactly where a foot lands. */
function footDrop(thigh: number, knee: number, spread: number): number {
  return (Math.cos(thigh) * THIGH + Math.cos(thigh - knee) * SHIN) * Math.cos(spread) + SOLE
}

/**
 * Joint angles for one player at one moment. Everything comes from play time (the gait table
 * and the ball track), so the same t always gives the same pose. No allocation.
 */
export function writePose(input: PoseInput, out: Float32Array, at: number): void {
  const { gait, position } = input
  const kind = STANCE[position]
  const stance = kind === 'snap' ? centerStance(input.snapped) : STANCES[kind]
  const speed = gait.speed
  const run = smoothstep(0.5, 3.2, speed)
  const sprint = smoothstep(2.5, 8, speed)
  const moveX = Math.cos(input.heading) * gait.vx + Math.sin(input.heading) * gait.vy
  const moveY = -Math.sin(input.heading) * gait.vx + Math.cos(input.heading) * gait.vy
  const ahead = speed < 0.05 ? 1 : moveX / speed
  const left = speed < 0.05 ? 0 : moveY / speed
  const back = Math.max(0, -ahead)
  const swing = Math.sin(gait.phase)
  const lift = Math.cos(gait.phase)

  // Linemen keep their base as they move. Everyone else stands up into a run.
  const low = Math.max(input.engaged * 0.75, back * 0.55, Math.abs(left) * 0.35)
  const stride = mix(0.32, 0.86, sprint) * ahead
  const base = mix(0.16, 0.24, sprint) + low * 0.45
  const bend = 0.3 + low * 0.75
  const kick = mix(0.75, 1.75, sprint) * mix(1, 0.6, low)
  const thighRunL = base + stride * swing
  const thighRunR = base - stride * swing
  const kneeRunL = bend + kick * Math.max(0, lift) ** 1.4
  const kneeRunR = bend + kick * Math.max(0, -lift) ** 1.4
  const shuffle = left * 0.24 * swing

  const thighL = mix(stance[1], thighRunL, run)
  const thighR = mix(stance[2], thighRunR, run)
  const kneeL = mix(stance[3], kneeRunL, run)
  const kneeR = mix(stance[4], kneeRunR, run)
  const wide = mix(stance[5], 0.05 + low * 0.14, run)
  const spreadL = wide + shuffle * run
  const spreadR = wide + shuffle * run

  let lean = mix(stance[0], mix(0.16, 0.3, sprint) * Math.max(0, ahead) + low * 0.3, run)
  const bank = Math.atan((speed * gait.turn) / 10.7) * 0.6
  const roll = -Math.min(0.32, Math.max(-0.32, bank))

  const footL = footDrop(thighL, kneeL, spreadL)
  const footR = footDrop(thighR, kneeR, spreadR)
  const flight = run * sprint * 0.05 * (1 - Math.cos(gait.phase * 2)) * 0.5
  const height = Math.max(footL, footR) - HIP + flight

  // Opposite arm to leg.
  const pump = mix(0.35, 0.95, sprint) * run
  let shoulderL = mix(stance[6], 0.05, run) - pump * swing * (ahead < 0 ? 0.5 : 1)
  let shoulderR = mix(stance[6], 0.05, run) + pump * swing * (ahead < 0 ? 0.5 : 1)
  let elbowL = mix(stance[8], 1.5 - 0.25 * swing, run)
  let elbowR = mix(stance[8], 1.5 + 0.25 * swing, run)
  let outL = mix(stance[7], 0.12, run)
  let outR = outL
  let inL = mix(stance[9], 0.35, run)
  let inR = inL

  const both = (amount: number, s: number, o: number, e: number, w: number) => {
    shoulderL = mix(shoulderL, s, amount)
    shoulderR = mix(shoulderR, s, amount)
    outL = mix(outL, o, amount)
    outR = mix(outR, o, amount)
    elbowL = mix(elbowL, e, amount)
    elbowR = mix(elbowR, e, amount)
    inL = mix(inL, w, amount)
    inR = mix(inR, w, amount)
  }
  if (input.engaged > 0) both(input.engaged, 1.0 + lean * 0.6, 0.1, 0.62, 0.22)
  if (input.carry > 0) {
    // The ball rides at 1.1 yd in front of the belt. A runner frees his left arm.
    const free = sprint * (position === 'QB' ? 0.4 : 1)
    const hold = input.carry
    const s = 0.3 + lean
    shoulderR = mix(shoulderR, s, hold)
    elbowR = mix(elbowR, 1.05, hold)
    outR = mix(outR, 0.06, hold)
    inR = mix(inR, 0.75, hold)
    shoulderL = mix(shoulderL, s, hold * (1 - free))
    elbowL = mix(elbowL, 1.05, hold * (1 - free))
    outL = mix(outL, 0.06, hold * (1 - free))
    inL = mix(inL, 0.75, hold * (1 - free))
  }
  if (input.reach > 0) both(input.reach, 1.25 + lean, 0.05, 0.4, 0.35)
  if (input.throwing >= 0) {
    const cock = Math.min(1, input.throwing)
    const follow = Math.max(0, input.throwing - 1)
    const up = smoothstep(0, 0.8, cock)
    if (follow === 0) {
      shoulderR = mix(shoulderR, 0.35, up)
      outR = mix(outR, 1.45, up)
      elbowR = mix(elbowR, 1.95, up)
      inR = mix(inR, -0.5, up)
      shoulderL = mix(shoulderL, 1.25, up)
      elbowL = mix(elbowL, 0.4, up)
    } else {
      const go = smoothstep(0, 0.45, follow)
      const settle = 1 - smoothstep(0.6, 1, follow)
      shoulderR = mix(shoulderR, mix(1.9, 1.1, go), settle)
      outR = mix(outR, mix(0.6, 0, go), settle)
      elbowR = mix(elbowR, mix(0.7, 0.2, go), settle)
      inR = mix(inR, 0.5 * go, settle)
      lean += 0.18 * go * settle
    }
  }

  out[at] = lean
  out[at + 1] = roll
  out[at + 2] = height
  out[at + 3] = lean * 0.85
  out[at + 4] = thighL
  out[at + 5] = spreadL
  out[at + 6] = kneeL
  // Flat while it carries weight, toe down as it comes through.
  out[at + 7] = -0.75 * run * Math.max(0, lift) * mix(0.4, 1, sprint)
  out[at + 8] = thighR
  out[at + 9] = spreadR
  out[at + 10] = kneeR
  out[at + 11] = -0.75 * run * Math.max(0, -lift) * mix(0.4, 1, sprint)
  out[at + 12] = shoulderL
  out[at + 13] = outL
  out[at + 14] = elbowL
  out[at + 15] = inL
  out[at + 16] = shoulderR
  out[at + 17] = outR
  out[at + 18] = elbowR
  out[at + 19] = inR
}

/**
 * The POV player's own arms. The rig is the same, but the hands ride higher than a real
 * runner's so the gloves come into the bottom of the picture, and never reach the middle.
 */
export function writeOwnArms(input: PoseInput, out: Float32Array): void {
  writePose(input, out, 0)
  const { gait } = input
  const run = smoothstep(0.5, 3.2, gait.speed)
  const sprint = smoothstep(2.5, 8, gait.speed)
  out[0] = 0
  out[1] = 0
  out[2] = 0
  out[3] = 0
  const swing = Math.sin(gait.phase)
  const arm = (at: number, forward: number) => {
    // Hand low and out of view on the back swing, up to the chin on the front swing.
    const reach = Math.max(-0.8, forward) * mix(0.8, 1, sprint)
    const s = mix(0.55, 0.73 + 0.54 * reach, run)
    const e = mix(1.0, 1.25 - 0.35 * reach, run)
    out[at] = s
    out[at + 1] = mix(0.05, 0.12, run)
    out[at + 2] = e
    out[at + 3] = mix(0.3, 0.32, run)
  }
  const cocked = input.throwing >= 0
  if (input.engaged > 0.05) {
    for (const at of [12, 16]) {
      out[at] = mix(0.5, 1.15, input.engaged)
      out[at + 1] = 0.16
      out[at + 2] = mix(1.2, 0.72, input.engaged)
      out[at + 3] = 0.12
    }
  } else if (input.reach > 0.05) {
    for (const at of [12, 16]) {
      out[at] = mix(0.6, 1.3, input.reach)
      out[at + 1] = 0.05
      out[at + 2] = mix(1.1, 0.6, input.reach)
      out[at + 3] = 0.3
    }
  } else if (!cocked && input.carry < 0.5) {
    arm(12, -swing)
    arm(16, swing)
  }
}

const hand: [number, number, number] = [0, 0, 0]

function turnZ(p: [number, number, number], a: number): void {
  const c = Math.cos(a)
  const s = Math.sin(a)
  const x = p[0]
  p[0] = c * x - s * p[1]
  p[1] = s * x + c * p[1]
}

function turnX(p: [number, number, number], a: number): void {
  const c = Math.cos(a)
  const s = Math.sin(a)
  const y = p[1]
  p[1] = c * y - s * p[2]
  p[2] = s * y + c * p[2]
}

function turnY(p: [number, number, number], a: number): void {
  const c = Math.cos(a)
  const s = Math.sin(a)
  const x = p[0]
  p[0] = c * x + s * p[2]
  p[2] = -s * x + c * p[2]
}

/**
 * Where a posed player's palm is, in his own frame: ahead, up, and to his right. The same
 * steps as the shader's arm (`athleteRig.ts`). The returned array is reused.
 */
export function palm(
  pose: ArrayLike<number>,
  at: number,
  side: 'left' | 'right',
): readonly [number, number, number] {
  const arm = at + (side === 'left' ? 12 : 16)
  const out = side === 'left' ? -1 : 1
  const upper = JOINT.shoulderY - JOINT.elbowY
  hand[0] = 0.01
  hand[1] = 0.84 - JOINT.elbowY
  hand[2] = 0
  turnZ(hand, pose[arm + 2] ?? 0)
  turnY(hand, (pose[arm + 3] ?? 0) * out)
  hand[1] -= upper
  turnX(hand, -(pose[arm + 1] ?? 0) * out)
  turnZ(hand, pose[arm] ?? 0)
  hand[1] += JOINT.shoulderY - JOINT.waist
  hand[2] += JOINT.shoulderZ * out
  turnX(hand, pose[at + 1] ?? 0)
  turnZ(hand, -(pose[at] ?? 0))
  hand[1] += JOINT.waist + (pose[at + 2] ?? 0)
  return hand
}
