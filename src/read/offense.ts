import type { Position } from '../play/types'

/**
 * The offense the read game runs: eleven players, each with a path in field yards.
 * Field frame as everywhere in the app: x downfield for the offense, y toward the
 * offense's left sideline, the ball at (losX, ballY) at the snap.
 */

export interface Point {
  x: number
  y: number
}

export interface OffensePlayer {
  id: string
  position: Position
  jersey: number
  /** Short name on the throw buttons: X, Z, H, Y, RB, or the play's slot. */
  label: string
  /** A receiver the QB can throw to. */
  eligible: boolean
  /** The player's spot at play time t (seconds after the snap). */
  at: (t: number, out: Point) => Point
}

export interface OffenseInput {
  /** Concept or play name, shown after the snap. */
  name: string
  formation: string
  losX: number
  ballY: number
  players: OffensePlayer[]
}

export interface Keyframe {
  t: number
  x: number
  y: number
}

/** A path through keyframes, held at the first and last. */
export function pathAt(frames: readonly Keyframe[], t: number, out: Point): Point {
  const first = frames[0]
  if (first == null) {
    out.x = 0
    out.y = 0
    return out
  }
  if (t <= first.t) {
    out.x = first.x
    out.y = first.y
    return out
  }
  for (let i = 0; i < frames.length - 1; i += 1) {
    const a = frames[i] as Keyframe
    const b = frames[i + 1] as Keyframe
    if (t <= b.t) {
      const span = b.t - a.t
      const u = span <= 0 ? 1 : (t - a.t) / span
      out.x = a.x + (b.x - a.x) * u
      out.y = a.y + (b.y - a.y) * u
      return out
    }
  }
  const last = frames[frames.length - 1] as Keyframe
  out.x = last.x
  out.y = last.y
  return out
}

/** Keyframes for running through points at a speed, with a short plant at sharp breaks. */
export function runPath(
  start: Point,
  points: readonly Point[],
  speed: number,
  startT = 0,
  plant = 0.12,
): Keyframe[] {
  const frames: Keyframe[] = [{ t: startT, x: start.x, y: start.y }]
  let t = startT
  let prev = start
  let prevDir: number | null = null
  for (const point of points) {
    const dx = point.x - prev.x
    const dy = point.y - prev.y
    const dist = Math.hypot(dx, dy)
    if (dist < 1e-6) continue
    const dir = Math.atan2(dy, dx)
    if (prevDir != null) {
      let turn = Math.abs(dir - prevDir) % (Math.PI * 2)
      if (turn > Math.PI) turn = Math.PI * 2 - turn
      if (turn > Math.PI / 3) {
        t += plant
        frames.push({ t, x: prev.x, y: prev.y })
      }
    }
    t += dist / speed
    frames.push({ t, x: point.x, y: point.y })
    prev = point
    prevDir = dir
  }
  return frames
}
