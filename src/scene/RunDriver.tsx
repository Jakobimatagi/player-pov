import { useFrame } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import { attachPlayer, cameraState } from '../camera/cameraState'
import { stickLook } from '../camera/look'
import { readSteer } from '../camera/steer'
import { nudgeOrbit, nudgeTopZoom, orbitState } from '../camera/orbit'
import { padReading } from '../input/padHub'
import { clearRun, driveRun, freeRun, isRunning, type Steer } from '../play/freeRun'
import type { CompiledPlay } from '../play/types'
import { clockState } from '../playback/clockState'
import { poseHeading } from './framePose'

/** Screen pixels a second the right stick is worth, for the cameras a finger drags. */
const DRAG_RATE = 420

const steer: Steer = { power: 0, angle: 0, frame: 'body' }

/**
 * The controller's sticks, once a frame: after the clock (-1) and before the players (0), so
 * everything drawn this frame agrees on where the hand-run player is.
 */
export function RunDriver({ play }: { play: CompiledPlay }) {
  const seenT = useRef(clockState.tRef.current)
  const qb = play.positions.indexOf('QB')
  const qbIndex = qb >= 0 ? qb : 0

  useEffect(() => {
    seenT.current = clockState.tRef.current
    if (freeRun.play !== play) clearRun()
  }, [play])

  useFrame((_, delta) => {
    const now = performance.now() / 1000
    const dt = Math.min(delta, 0.1)
    const t = clockState.tRef.current
    const fromT = seenT.current
    seenT.current = t

    const { left, right } = padReading
    const mode = cameraState.mode
    if (mode === 'pov') stickLook(right.x, right.y, now, dt)
    else if (right.x !== 0 || right.y !== 0) {
      if (mode === 'broadcast')
        nudgeOrbit(right.x * DRAG_RATE * dt, right.y * DRAG_RATE * 0.6 * dt, now)
      else nudgeTopZoom(Math.exp(right.y * dt * 1.4), now)
    }

    readSteer(left.x, left.y, mode, orbitState.active ? orbitState.yaw : 0, steer)
    let index = cameraState.attached
    if (index < 0 && steer.power > 0) {
      // Nobody picked yet: the stick takes whoever POV would look through.
      index = cameraState.povSubject >= 0 ? cameraState.povSubject : qbIndex
      if (mode !== 'pov') attachPlayer(index)
    }
    if (index < 0) index = freeRun.index >= 0 ? freeRun.index : qbIndex
    driveRun(
      {
        play,
        index,
        fromT,
        t,
        dt,
        // While the play is on screen, start from the facing on screen.
        heading: isRunning(play, index, fromT) ? undefined : poseHeading[index],
      },
      steer,
    )
  }, -0.5)

  return null
}
