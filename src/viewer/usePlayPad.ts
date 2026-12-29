import { useEffect, useRef } from 'react'
import { attachPlayer, cameraState, selectMode } from '../camera/cameraState'
import { hopInTeam, nearestOpponent } from '../camera/hop'
import { lookState, resetLook } from '../camera/look'
import type { CamMode } from '../camera/modes'
import type { PadButton, PadReading } from '../input/pad'
import { subscribePad } from '../input/padHub'
import { clearRun, freeRun } from '../play/freeRun'
import type { CompiledPlay } from '../play/types'
import { clockState, replayClock, seekClock, spaceClock } from '../playback/clockState'
import { shuttleClock, shuttleRate } from '../playback/shuttle'
import { poseXY } from '../scene/framePose'

const NEXT_MODE: Record<CamMode, CamMode> = {
  pov: 'broadcast',
  broadcast: 'topdown',
  topdown: 'pov',
}
/** One press of the d-pad, in play seconds. The same as the , and . keys. */
export const PAD_STEP = 0.1
export const SLOW_RATE = 0.5
/** A stick pushed this far gets clicked by accident, so its click is not a button then. */
const CLICK_MAX = 0.5

export interface PadActions {
  /** Null at the end of the list, or when there is no list. */
  stepPlay: (dir: 1 | -1) => void
  toggleHelp: () => void
  /** The button map is open. */
  helpOpen: () => boolean
  say: (message: string) => void
}

function redraw(): void {
  cameraState.movingRef.current = true
  clockState.invalidateRef.current()
}

/** The drawn play again: his run is forgotten and the camera glides back to him. */
export function backToDrawn(): boolean {
  if (freeRun.play == null) return false
  clearRun()
  cameraState.transitionUntil = performance.now() / 1000 + 0.6
  redraw()
  return true
}

/** The player the controller is on: the one picked, else the one POV looks through. */
function subject(qbIndex: number): number {
  if (cameraState.attached >= 0) return cameraState.attached
  return cameraState.mode === 'pov' && cameraState.povSubject >= 0
    ? cameraState.povSubject
    : qbIndex
}

/** What each button does in the 3D viewer. `docs/controller.md` and the on-screen map list it. */
export function pressPlayPad(
  button: PadButton,
  repeat: boolean,
  reading: PadReading,
  play: CompiledPlay,
  actions: PadActions,
): void {
  if (repeat && button !== 'left' && button !== 'right') return
  const qb = play.positions.indexOf('QB')
  const qbIndex = qb >= 0 ? qb : 0
  switch (button) {
    case 'south':
      spaceClock()
      return
    case 'west':
      replayClock()
      return
    case 'east':
      if (actions.helpOpen()) actions.toggleHelp()
      else if (backToDrawn()) actions.say('Back to the drawn route')
      return
    case 'north':
      selectMode(NEXT_MODE[cameraState.mode], qbIndex)
      redraw()
      return
    case 'rb':
      actions.stepPlay(1)
      return
    case 'lb':
      actions.stepPlay(-1)
      return
    case 'left':
    case 'right':
      clockState.playingRef.current = false
      seekClock(clockState.tRef.current + (button === 'left' ? -PAD_STEP : PAD_STEP))
      return
    case 'up':
      attachPlayer(hopInTeam(play, subject(qbIndex), 1))
      redraw()
      return
    case 'down':
      attachPlayer(nearestOpponent(play, subject(qbIndex), poseXY))
      redraw()
      return
    case 'ls':
      if (Math.hypot(reading.left.x, reading.left.y) > CLICK_MAX) return
      toggleSlow(actions)
      return
    case 'view':
      toggleSlow(actions)
      return
    case 'rs':
      resetLook()
      redraw()
      return
    case 'menu':
      actions.toggleHelp()
  }
}

function toggleSlow(actions: PadActions): void {
  const slow = clockState.rateRef.current < 1
  clockState.rateRef.current = slow ? 1 : SLOW_RATE
  actions.say(slow ? 'Normal speed' : 'Slow motion')
}

/** True while a stick or trigger needs the picture drawn again, with the play stopped or not. */
function needsFrame(reading: PadReading): boolean {
  return (
    reading.left.x !== 0 ||
    reading.left.y !== 0 ||
    reading.right.x !== 0 ||
    reading.right.y !== 0 ||
    clockState.shuttleRef.current !== 0 ||
    lookState.stick ||
    freeRun.strolling
  )
}

/** Runs the 3D viewer from a controller. The sticks themselves are read in `RunDriver`. */
export function usePlayPad(play: CompiledPlay | null, actions: PadActions): void {
  const latest = useRef(actions)
  useEffect(() => {
    latest.current = actions
  })

  useEffect(() => {
    // With no play up (loading, or one that failed), Next and Previous still get you off it.
    const unsubscribe = subscribePad({
      press: (button, repeat, reading) => {
        if (play != null) pressPlayPad(button, repeat, reading, play, latest.current)
        else if (!repeat && button === 'rb') latest.current.stepPlay(1)
        else if (!repeat && button === 'lb') latest.current.stepPlay(-1)
      },
      frame: (reading) => {
        if (play == null) return
        shuttleClock(shuttleRate(reading.lt, reading.rt))
        if (needsFrame(reading)) clockState.invalidateRef.current()
      },
      lost: () => {
        if (play == null) return
        shuttleClock(0)
        clockState.playingRef.current = false
        latest.current.say('Controller disconnected. The play is paused.')
      },
    })
    return () => {
      shuttleClock(0)
      unsubscribe()
    }
  }, [play])
}
