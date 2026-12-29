import { useEffect, useRef } from 'react'
import type { PadButton, PadReading } from '../input/pad'
import { subscribePad } from '../input/padHub'
import { shuttleRate } from '../playback/shuttle'

/** The parts of a video element the controller uses. */
export interface ClipVideo {
  currentTime: number
  readonly duration: number
  readonly paused: boolean
  readonly ended: boolean
  readonly seeking: boolean
  playbackRate: number
  muted: boolean
  play: () => Promise<void>
  pause: () => void
}

/** A trigger being held on a clip. */
export interface ClipShuttle {
  /** 0 is off, 1 fast forward, -1 rewind. */
  dir: -1 | 0 | 1
  /** The clip was playing when the trigger went down, so it plays on after. */
  resume: boolean
  /** Where a rewind has got to. A video takes a moment to show each picture. */
  at: number
}

export function createClipShuttle(): ClipShuttle {
  return { dir: 0, resume: false, at: 0 }
}

/** Some browsers only let a silent video start without a tap, and a controller is not a tap. */
export function playClip(video: ClipVideo): void {
  video.play().catch(() => {
    if (video.muted) return
    video.muted = true
    video.play().catch(() => undefined)
  })
}

/**
 * One frame of the triggers on a clip. A video can't play backward, so a rewind steps back
 * through its pictures as fast as the browser can show them.
 */
export function shuttleClip(
  video: ClipVideo,
  state: ClipShuttle,
  rate: number,
  dt: number,
  normalRate: number,
): void {
  const dir = Math.sign(rate) as -1 | 0 | 1
  if (dir !== state.dir) {
    if (state.dir === 0) state.resume = !video.paused || video.ended
    state.dir = dir
    if (dir === 0) {
      video.playbackRate = normalRate
      if (state.resume && !video.ended) {
        if (video.paused) playClip(video)
      } else video.pause()
      return
    }
    if (dir < 0) {
      video.pause()
      state.at = video.currentTime
    } else if (!video.ended) playClip(video)
  }
  if (dir > 0) video.playbackRate = rate
  if (dir < 0) {
    state.at = Math.max(0, state.at + rate * dt)
    if (!video.seeking) video.currentTime = state.at
  }
}

export interface ClipPadActions {
  video: () => ClipVideo | null
  rate: number
  setRate: (rate: number) => void
  toggle: () => void
  step: (dir: -1 | 1) => void
  stepClip?: ((dir: -1 | 1) => void) | undefined
}

const SLOW = 0.5

export function pressClipPad(button: PadButton, repeat: boolean, actions: ClipPadActions): void {
  if (button === 'left' || button === 'right') {
    actions.step(button === 'left' ? -1 : 1)
    return
  }
  if (repeat) return
  const video = actions.video()
  switch (button) {
    case 'south':
      actions.toggle()
      return
    case 'west':
      if (video == null) return
      video.currentTime = 0
      playClip(video)
      return
    case 'rb':
      actions.stepClip?.(1)
      return
    case 'lb':
      actions.stepClip?.(-1)
      return
    case 'ls':
    case 'view':
      actions.setRate(actions.rate < 1 ? 1 : SLOW)
  }
}

/** Runs a film clip from a controller, with the same buttons as the 3D viewer. */
export function useClipPad(actions: ClipPadActions): void {
  const latest = useRef(actions)
  useEffect(() => {
    latest.current = actions
  })
  useEffect(() => {
    const shuttle = createClipShuttle()
    return subscribePad({
      press: (button, repeat) => pressClipPad(button, repeat, latest.current),
      frame: (reading: PadReading, dt) => {
        const video = latest.current.video()
        if (video != null)
          shuttleClip(video, shuttle, shuttleRate(reading.lt, reading.rt), dt, latest.current.rate)
      },
      lost: () => latest.current.video()?.pause(),
    })
  }, [])
}
