import type { GaitSample } from '../play/gait'

/** How far a running head moves off the smooth POV camera. Yards and radians. */
export interface HeadMotion {
  up: number
  side: number
  /** Positive tips the head to the player's left. */
  roll: number
  pitch: number
}

export const HEAD_ROLL_LIMIT = 0.11
export const HEAD_BOB_LIMIT = 0.06

const GRAVITY = 10.7

function smoothstep(a: number, b: number, v: number): number {
  const u = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return u * u * (3 - 2 * u)
}

export function createHeadMotion(): HeadMotion {
  return { up: 0, side: 0, roll: 0, pitch: 0 }
}

/**
 * Head bob, sway and lean for one moment of the play. It reads only the gait table, so a
 * paused or scrubbed play holds still at the right spot in the stride. `still` is the
 * reduced-motion setting: the head stays level.
 */
export function headMotion(gait: GaitSample, still: boolean, out: HeadMotion): HeadMotion {
  if (still) {
    out.up = 0
    out.side = 0
    out.roll = 0
    out.pitch = 0
    return out
  }
  const run = smoothstep(0.6, 3.5, gait.speed) * (0.45 + 0.55 * Math.min(1, gait.speed / 8))
  // Lowest as a foot lands under the hips, highest between steps.
  out.up = -run * 0.042 * Math.cos(gait.phase * 2)
  out.side = run * 0.03 * Math.sin(gait.phase)
  out.pitch = -run * (0.012 + 0.012 * Math.cos(gait.phase * 2 + 0.7))
  const lean = Math.atan((gait.speed * gait.turn) / GRAVITY) * 0.3
  const roll = run * 0.017 * Math.sin(gait.phase + 0.4) + lean
  out.roll = Math.min(HEAD_ROLL_LIMIT, Math.max(-HEAD_ROLL_LIMIT, roll))
  return out
}
