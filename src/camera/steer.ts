import type { Steer } from '../play/freeRun'
import type { CamMode } from './modes'

/** Which way the left stick points on the field, for the camera in use. */
export function readSteer(
  x: number,
  y: number,
  mode: CamMode,
  orbitYawDeg: number,
  out: Steer,
): Steer {
  out.power = Math.min(1, Math.hypot(x, y))
  if (out.power === 0) return out
  // Up on the stick is ahead. Left is counterclockwise from it, like a heading.
  const stick = Math.atan2(-x, y)
  if (mode === 'pov') {
    out.frame = 'body'
    out.angle = stick
    return out
  }
  out.frame = 'field'
  // Up the screen: downfield from above, and across the field from the sideline camera.
  out.angle =
    mode === 'topdown' ? stick : stick + Math.PI / 2 + ((orbitYawDeg % 360) * Math.PI) / 180
  return out
}
