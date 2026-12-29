import {
  clearReading,
  createMemory,
  createReading,
  isTouched,
  PAD_BUTTONS,
  padFamily,
  readPad,
  type PadButton,
  type PadFamily,
  type PadMemory,
  type PadReading,
  type RawPad,
} from './pad'
import { keepAwake, letSleep } from './screenAwake'

/**
 * The page's one controller reader. The browser has no events for sticks or buttons, so this
 * asks once per frame, but only while a controller is there and a page is listening.
 */

/** A held button repeats after this long, then this often. Seconds. */
const REPEAT_AFTER = 0.4
const REPEAT_EVERY = 0.1

export interface PadListener {
  /** A button went down. `repeat` is true for the extra calls while it stays down. */
  press?: (button: PadButton, repeat: boolean, reading: PadReading) => void
  /** Every frame while a controller is on. dt is seconds. */
  frame?: (reading: PadReading, dt: number, now: number) => void
  /** The controller in use went away. */
  lost?: () => void
}

export interface PadInfo {
  connected: boolean
  family: PadFamily
}

/** The live reading. All zero when no controller is on. */
export const padReading: PadReading = createReading()

let info: PadInfo = { connected: false, family: 'xbox' }
let activeIndex = -1
const memories = new Map<number, { id: string; memory: PadMemory; reading: PadReading }>()
/** Buttons that are down, and when each one next repeats. */
const wasDown = new Map<PadButton, number>()
const listeners = new Set<PadListener>()
const watchers = new Set<() => void>()
let frameId = 0
let lastFrame = 0
let looking = 0
let lastTold = 0

export function padInfo(): PadInfo {
  return info
}

export function watchPadInfo(listener: () => void): () => void {
  watchers.add(listener)
  return () => watchers.delete(listener)
}

function setInfo(connected: boolean, family: PadFamily): void {
  if (info.connected === connected && info.family === family) return
  info = { connected, family }
  watchers.forEach((listener) => listener())
}

export function padSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function'
}

/** The controllers the browser reports now. A page may be refused them, so it can be none. */
function currentPads(): RawPad[] {
  if (!padSupported()) return []
  try {
    return [...navigator.getGamepads()].filter(
      (pad): pad is Gamepad => pad != null && pad.connected !== false && pad.axes.length >= 2,
    )
  } catch {
    return []
  }
}

/**
 * One look at the controllers. The last one touched is in charge, so a second controller in
 * the room can take over and a dead one never holds the play.
 */
export function pollPads(pads: readonly RawPad[], now: number, dt: number): void {
  for (const index of memories.keys()) {
    if (!pads.some((pad) => pad.index === index)) memories.delete(index)
  }
  let touched = -1
  for (const pad of pads) {
    let entry = memories.get(pad.index)
    if (entry == null || entry.id !== pad.id) {
      entry = { id: pad.id, memory: createMemory(), reading: createReading() }
      memories.set(pad.index, entry)
    }
    readPad(pad, entry.memory, now, entry.reading)
    if (touched < 0 && pad.index !== activeIndex && isTouched(entry.reading)) touched = pad.index
  }
  const current = memories.get(activeIndex)
  if (current == null || (touched >= 0 && !isTouched(current.reading))) {
    const next = touched >= 0 ? touched : (pads[0]?.index ?? -1)
    if (current == null && activeIndex >= 0) {
      release()
      listeners.forEach((listener) => listener.lost?.())
    }
    activeIndex = next
    wasDown.clear()
    if (current == null) {
      // The press that woke the controller up is not also a command.
      const woke = memories.get(next)
      for (const name of PAD_BUTTONS) {
        if (woke?.reading.buttons[name] === true) wasDown.set(name, now + REPEAT_AFTER)
      }
    }
  }
  const active = memories.get(activeIndex)
  if (active == null) {
    release()
    setInfo(false, info.family)
    return
  }
  setInfo(true, padFamily(active.id))
  const { reading } = active
  Object.assign(padReading.left, reading.left)
  Object.assign(padReading.right, reading.right)
  padReading.lt = reading.lt
  padReading.rt = reading.rt
  Object.assign(padReading.buttons, reading.buttons)
  for (const name of PAD_BUTTONS) {
    if (!reading.buttons[name]) {
      wasDown.delete(name)
      continue
    }
    const repeats = wasDown.get(name)
    if (repeats == null) {
      wasDown.set(name, now + REPEAT_AFTER)
      listeners.forEach((listener) => listener.press?.(name, false, padReading))
    } else if (now >= repeats) {
      wasDown.set(name, now + REPEAT_EVERY)
      listeners.forEach((listener) => listener.press?.(name, true, padReading))
    }
  }
  listeners.forEach((listener) => listener.frame?.(padReading, dt, now))
}

/** Sent to the window, about once a second, while a controller is being used. */
export const PAD_INPUT = 'padinput'

/** A controller sends no touch or key events, so say someone is here and keep the screen on. */
function noteUse(now: number): void {
  if (typeof window === 'undefined') return
  const touched = isTouched(padReading)
  keepAwake(touched, now)
  if (!touched || now - lastTold < 1) return
  lastTold = now
  window.dispatchEvent(new Event(PAD_INPUT))
}

function release(): void {
  clearReading(padReading)
  wasDown.clear()
}

function tick(time: number): void {
  frameId = 0
  const now = time / 1000
  const dt = lastFrame === 0 ? 0 : Math.min(0.1, Math.max(0, now - lastFrame))
  lastFrame = now
  pollPads(currentPads(), now, dt)
  if (info.connected) {
    noteUse(now)
    schedule()
  } else lastFrame = 0
}

function schedule(): void {
  if (frameId !== 0 || listeners.size === 0 || typeof requestAnimationFrame !== 'function') return
  frameId = requestAnimationFrame(tick)
}

/** A hidden page stops getting frames, so nothing would let go of a held stick. */
function onHide(): void {
  if (!document.hidden) return
  release()
  lastFrame = 0
}

function start(): void {
  window.addEventListener('gamepadconnected', schedule)
  document.addEventListener('visibilitychange', onHide)
  // The event is not sent again for a controller the browser had already shown another page.
  looking = window.setInterval(() => {
    if (!info.connected && currentPads().length > 0) schedule()
  }, 1000)
  schedule()
}

function stop(): void {
  window.removeEventListener('gamepadconnected', schedule)
  document.removeEventListener('visibilitychange', onHide)
  window.clearInterval(looking)
  if (frameId !== 0) cancelAnimationFrame(frameId)
  frameId = 0
  lastFrame = 0
  // What is down stays noted. The viewer listens afresh for each play, and a bumper still held
  // from the last one must not skip another.
  clearReading(padReading)
  letSleep()
}

export function subscribePad(listener: PadListener): () => void {
  listeners.add(listener)
  if (listeners.size === 1 && typeof window !== 'undefined') start()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && typeof window !== 'undefined') stop()
  }
}
