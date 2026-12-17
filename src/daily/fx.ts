import { useSyncExternalStore } from 'react'
import type { Level } from './scan'

/**
 * The Daily Read's feel: sounds, a buzz on phones, and the view settings. Every sound is
 * made in the browser with Web Audio, so there are no files to load and nothing to license.
 * Sounds only start after a tap or a key press, which is when browsers allow audio.
 */

/** The 2D board from above, or in the pocket: the field from just behind the quarterback. */
export type View = 'board' | 'pocket'

export interface FxSettings {
  sound: boolean
  view: View
  /** Draw the offensive and defensive lines. Off keeps only rushers who come free. */
  linemen: boolean
  /** How fast the eyes move through the reads in the pocket view. */
  level: Level
}

const KEY = 'daily-read-2d:fx'
const LEVEL_IDS: readonly Level[] = ['high-school', 'college', 'nfl']
const DEFAULTS: FxSettings = { sound: true, view: 'board', linemen: true, level: 'college' }

let settings: FxSettings = load()
const listeners = new Set<() => void>()

function load(): FxSettings {
  try {
    const raw = globalThis.localStorage?.getItem(KEY)
    if (raw != null) {
      const saved = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<FxSettings>) }
      if (!LEVEL_IDS.includes(saved.level)) saved.level = DEFAULTS.level
      return saved
    }
  } catch {
    // fall through
  }
  return { ...DEFAULTS }
}

export function fxSettings(): FxSettings {
  return settings
}

export function setFx(change: Partial<FxSettings>): void {
  settings = { ...settings, ...change }
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(settings))
  } catch {
    // ignore
  }
  listeners.forEach((fn) => fn())
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function useFx(): FxSettings {
  return useSyncExternalStore(subscribe, fxSettings, fxSettings)
}

/** True when the device asks for less motion. Camera moves, shakes and confetti stay off. */
export function reducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

const motionQuery = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')

export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (fn) => {
      const q = motionQuery()
      q?.addEventListener('change', fn)
      return () => q?.removeEventListener('change', fn)
    },
    reducedMotion,
    () => false,
  )
}

// ---------------------------------------------------------------- haptics

export function buzz(pattern: number | readonly number[]): void {
  try {
    const nav = globalThis.navigator as Navigator | undefined
    nav?.vibrate?.(pattern as number[])
  } catch {
    // ignore: not every browser buzzes
  }
}

// ---------------------------------------------------------------- sound

let ctx: AudioContext | null = null
let master: GainNode | null = null
let noiseBuffer: AudioBuffer | null = null

function audio(): { ac: AudioContext; out: GainNode } | null {
  if (!settings.sound) return null
  const Ctor = globalThis.AudioContext as typeof AudioContext | undefined
  if (Ctor == null) return null
  try {
    if (ctx == null) {
      ctx = new Ctor()
      master = ctx.createGain()
      master.gain.value = 0.32
      master.connect(ctx.destination)
    }
    if (ctx.state === 'suspended') void ctx.resume()
    return master == null ? null : { ac: ctx, out: master }
  } catch {
    return null
  }
}

function noise(ac: AudioContext): AudioBuffer {
  if (noiseBuffer != null && noiseBuffer.sampleRate === ac.sampleRate) return noiseBuffer
  const length = ac.sampleRate * 2
  const buffer = ac.createBuffer(1, length, ac.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1
  noiseBuffer = buffer
  return buffer
}

/** A pitched blip: oscillator from f0 to f1 with a quick attack and an exponential tail. */
function tone(
  a: { ac: AudioContext; out: GainNode },
  opts: {
    type?: OscillatorType
    f0: number
    f1?: number
    at?: number
    len: number
    gain?: number
    vibrato?: { rate: number; depth: number }
  },
) {
  const { ac, out } = a
  const start = ac.currentTime + (opts.at ?? 0)
  const osc = ac.createOscillator()
  const env = ac.createGain()
  osc.type = opts.type ?? 'sine'
  osc.frequency.setValueAtTime(opts.f0, start)
  if (opts.f1 != null) osc.frequency.exponentialRampToValueAtTime(opts.f1, start + opts.len)
  if (opts.vibrato != null) {
    const lfo = ac.createOscillator()
    const depth = ac.createGain()
    lfo.frequency.value = opts.vibrato.rate
    depth.gain.value = opts.vibrato.depth
    lfo.connect(depth).connect(osc.frequency)
    lfo.start(start)
    lfo.stop(start + opts.len + 0.05)
  }
  const peak = opts.gain ?? 0.5
  env.gain.setValueAtTime(0.0001, start)
  env.gain.exponentialRampToValueAtTime(peak, start + 0.01)
  env.gain.exponentialRampToValueAtTime(0.0001, start + opts.len)
  osc.connect(env).connect(out)
  osc.start(start)
  osc.stop(start + opts.len + 0.05)
}

/** Filtered noise: crowd, wind, pads hitting. */
function hiss(
  a: { ac: AudioContext; out: GainNode },
  opts: {
    filter: BiquadFilterType
    f0: number
    f1?: number
    q?: number
    at?: number
    attack?: number
    len: number
    gain?: number
  },
) {
  const { ac, out } = a
  const start = ac.currentTime + (opts.at ?? 0)
  const src = ac.createBufferSource()
  src.buffer = noise(ac)
  src.loop = true
  const filter = ac.createBiquadFilter()
  filter.type = opts.filter
  filter.Q.value = opts.q ?? 1
  filter.frequency.setValueAtTime(opts.f0, start)
  if (opts.f1 != null) filter.frequency.exponentialRampToValueAtTime(opts.f1, start + opts.len)
  const env = ac.createGain()
  const peak = opts.gain ?? 0.4
  const attack = opts.attack ?? 0.008
  env.gain.setValueAtTime(0.0001, start)
  env.gain.exponentialRampToValueAtTime(peak, start + attack)
  env.gain.exponentialRampToValueAtTime(0.0001, start + opts.len)
  src.connect(filter).connect(env).connect(out)
  src.start(start, Math.random())
  src.stop(start + opts.len + 0.05)
}

export type Sound =
  | 'tap'
  | 'set'
  | 'hut'
  | 'throw'
  | 'catch'
  | 'first'
  | 'touchdown'
  | 'pick'
  | 'sack'
  | 'incomplete'
  | 'away'
  | 'tick'
  | 'medal'

export function play(sound: Sound): void {
  const a = audio()
  if (a == null) return
  switch (sound) {
    case 'tap':
      tone(a, { type: 'triangle', f0: 880, f1: 660, len: 0.06, gain: 0.15 })
      break
    case 'set':
      tone(a, { type: 'square', f0: 220, f1: 200, len: 0.09, gain: 0.08 })
      break
    case 'hut':
      // The ball off the center's hands, and the line firing out.
      tone(a, { f0: 150, f1: 55, len: 0.16, gain: 0.7 })
      hiss(a, { filter: 'lowpass', f0: 900, f1: 200, len: 0.12, gain: 0.35 })
      hiss(a, {
        filter: 'bandpass',
        f0: 500,
        q: 0.7,
        at: 0.05,
        attack: 0.04,
        len: 0.45,
        gain: 0.12,
      })
      break
    case 'throw':
      hiss(a, { filter: 'bandpass', f0: 600, f1: 2400, q: 1.4, attack: 0.03, len: 0.32, gain: 0.3 })
      break
    case 'catch':
      tone(a, { f0: 240, f1: 120, len: 0.09, gain: 0.55 })
      hiss(a, { filter: 'highpass', f0: 1800, len: 0.05, gain: 0.25 })
      break
    case 'first':
      crowd(a, 0.9, 0.28)
      tone(a, { type: 'triangle', f0: 523, len: 0.14, gain: 0.18, at: 0.05 })
      tone(a, { type: 'triangle', f0: 784, len: 0.24, gain: 0.18, at: 0.17 })
      break
    case 'touchdown':
      crowd(a, 1.8, 0.38)
      ;[392, 523, 659, 784].forEach((f, i) =>
        tone(a, {
          type: 'square',
          f0: f,
          len: i === 3 ? 0.5 : 0.14,
          gain: 0.09,
          at: 0.05 + i * 0.12,
        }),
      )
      break
    case 'pick':
      tone(a, { type: 'sawtooth', f0: 220, f1: 90, len: 0.6, gain: 0.14 })
      hiss(a, { filter: 'lowpass', f0: 500, f1: 250, attack: 0.15, len: 1.1, gain: 0.2 })
      whistle(a, 0.55)
      break
    case 'sack':
      tone(a, { f0: 110, f1: 40, len: 0.22, gain: 0.8 })
      hiss(a, { filter: 'lowpass', f0: 1400, f1: 180, len: 0.25, gain: 0.5 })
      whistle(a, 0.35)
      break
    case 'incomplete':
      hiss(a, { filter: 'lowpass', f0: 450, f1: 250, attack: 0.12, len: 0.8, gain: 0.16 })
      whistle(a, 0.2)
      break
    case 'away':
      whistle(a, 0.1)
      break
    case 'tick':
      tone(a, { type: 'square', f0: 1500, len: 0.025, gain: 0.05 })
      break
    case 'medal':
      ;[523, 659, 784, 1047].forEach((f, i) =>
        tone(a, { type: 'triangle', f0: f, len: 0.35, gain: 0.16, at: i * 0.08 }),
      )
      crowd(a, 1.2, 0.22)
      break
  }
}

function crowd(a: { ac: AudioContext; out: GainNode }, len: number, gain: number) {
  hiss(a, { filter: 'bandpass', f0: 900, f1: 1300, q: 0.6, attack: 0.18, len, gain })
  hiss(a, { filter: 'bandpass', f0: 2600, q: 1.2, attack: 0.25, len: len * 0.8, gain: gain * 0.4 })
}

function whistle(a: { ac: AudioContext; out: GainNode }, at: number) {
  tone(a, {
    f0: 2900,
    len: 0.32,
    gain: 0.12,
    at,
    vibrato: { rate: 34, depth: 120 },
  })
}
