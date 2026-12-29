import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cameraState, selectMode } from '../src/camera/cameraState'
import {
  LOOK_YAW_LIMIT,
  lookNeedsFrame,
  lookState,
  resetLook,
  setHoldLook,
  stickLook,
} from '../src/camera/look'
import { readSteer } from '../src/camera/steer'
import { createClipShuttle, pressClipPad, shuttleClip, type ClipVideo } from '../src/chart/clipPad'
import {
  createMemory,
  createReading,
  createRest,
  padFamily,
  readPad,
  shapeStick,
  type PadButton,
  type RawPad,
} from '../src/input/pad'
import { padInfo, padReading, pollPads, subscribePad } from '../src/input/padHub'
import { compilePlay } from '../src/play/compile'
import { FIELD_LENGTH, FIELD_WIDTH } from '../src/play/coords'
import {
  ballRun,
  beginRun,
  CATCH_REACH,
  clearRun,
  createSample,
  driveRun,
  freeRun,
  gaitRun,
  isRunning,
  poseRun,
  sampleRun,
  stepRun,
  topSpeed,
  type RunSample,
  type Steer,
} from '../src/play/freeRun'
import { gaitOf, sampleGait, type GaitSample } from '../src/play/gait'
import { validatePlay } from '../src/play/load'
import {
  forgetPlayOrder,
  orderFromRows,
  playOrderFor,
  rememberPlayOrder,
  stepPlay,
} from '../src/play/playOrder'
import { samplePlayer } from '../src/play/sample'
import type { BallPose, PlayerPose } from '../src/play/types'
import { advanceClock, clockState } from '../src/playback/clockState'
import { SHUTTLE_MAX, shuttleClock, shuttleRate } from '../src/playback/shuttle'
import { PadHelp } from '../src/ui/PadHelp'
import { padMap } from '../src/ui/padMap'
import { pressPlayPad, SLOW_RATE, type PadActions } from '../src/viewer/usePlayPad'

const checked = validatePlay(
  JSON.parse(readFileSync('public/plays/trips-right-vs-cover2.json', 'utf8')) as unknown,
)
if (!checked.ok) throw new Error('fixture')
const play = compilePlay(checked.play)
const qb = play.positions.indexOf('QB')
const safety = play.positions.indexOf('S')
const DT = 1 / 60

function raw(over: Partial<RawPad> & { down?: number[]; values?: Record<number, number> }): RawPad {
  const { down = [], values = {}, ...rest } = over
  return {
    id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
    index: 0,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, (_, i) => ({
      pressed: down.includes(i) || (values[i] ?? 0) > 0.1,
      value: values[i] ?? (down.includes(i) ? 1 : 0),
    })),
    ...rest,
  }
}

/** Reads a pad twice, so the first reading only sets where its sticks rest. */
function read(pad: RawPad, rest: readonly number[] = pad.axes.map(() => 0)) {
  const memory = createMemory()
  const out = createReading()
  readPad({ ...pad, axes: rest }, memory, 0, out)
  return readPad(pad, memory, 0.1, out)
}

const go = (power: number, degrees = 0, frame: Steer['frame'] = 'body'): Steer => ({
  power,
  angle: (degrees * Math.PI) / 180,
  frame,
})
const stop = go(0)

/** Plays `seconds` of the play at 60 frames a second with one stick position held. */
function drive(index: number, from: number, seconds: number, steer: Steer): number {
  let t = from
  for (let k = 0; k < Math.round(seconds / DT); k += 1) {
    driveRun({ play, index, fromT: t, t: t + DT, dt: DT }, steer)
    t += DT
  }
  return t
}

const at = (t: number): RunSample => ({ ...sampleRun(freeRun, t, createSample()) })
const speed = (s: RunSample) => Math.hypot(s.vx, s.vy)

beforeEach(() => {
  clearRun()
  forgetPlayOrder()
  resetLook()
  setHoldLook(false, 0)
  lookState.gyroOn = false
  cameraState.lockedTo = -1
  cameraState.mode = 'pov'
  cameraState.attached = -1
  cameraState.povSubject = qb
  clockState.tRef.current = 0
  clockState.startRef.current = 0
  clockState.durationRef.current = 4
  clockState.playingRef.current = false
  clockState.rateRef.current = 1
  clockState.shuttleRef.current = 0
  clockState.invalidateRef.current = () => undefined
})

describe('reading a controller', () => {
  it('reads the standard layout, with up as positive', () => {
    const got = read(raw({ axes: [1, -1, -1, 0], down: [0, 5, 12], values: { 6: 1, 7: 0.5 } }))
    expect(got.left.x).toBeCloseTo(Math.SQRT1_2, 5)
    expect(got.left.y).toBeCloseTo(Math.SQRT1_2, 5)
    expect(got.right.x).toBeCloseTo(-1, 5)
    expect(got.lt).toBeCloseTo(1, 5)
    expect(got.rt).toBeGreaterThan(0.4)
    expect(got.rt).toBeLessThan(0.55)
    const down = Object.entries(got.buttons).filter(([, on]) => on)
    expect(down.map(([name]) => name)).toEqual(['south', 'rb', 'up'])
  })

  it('reads a Sony controller the browser did not remap', () => {
    const pad = raw({
      id: '054c-09cc-Wireless Controller',
      mapping: '',
      axes: [0, 0, 1, -1, -1, 0, 0, 0],
      down: [1],
    })
    const got = read(pad)
    expect(got.right.x).toBeCloseTo(1, 5)
    expect(got.buttons.south).toBe(true)
    expect(got.buttons.east).toBe(false)
  })

  it('reads an Xbox controller straight off a Linux driver, triggers and d-pad on axes', () => {
    const base = { id: 'Microsoft X-Box pad', mapping: '', buttons: raw({}).buttons.slice(0, 11) }
    const memory = createMemory()
    const out = createReading()
    // Before a trigger moves, the driver reports 0, which would be half pulled.
    readPad(raw({ ...base, axes: [0, 0, 0, 0, 0, 0, 0, 0] }), memory, 0, out)
    expect(out.lt).toBe(0)
    readPad(raw({ ...base, axes: [0, 0, -1, 0, 0, -1, 0, 0] }), memory, 0.1, out)
    readPad(raw({ ...base, axes: [0, 0, 1, 1, 0, -1, -1, 0] }), memory, 0.2, out)
    expect(out.lt).toBeCloseTo(1, 5)
    expect(out.rt).toBe(0)
    expect(out.right.x).toBeCloseTo(1, 5)
    expect(out.buttons.left).toBe(true)
  })

  it('does not break on missing sticks, buttons or odd numbers', () => {
    const got = read(raw({ axes: [Number.NaN, 0], buttons: [] }), [0, 0])
    expect(got).toEqual(createReading())
  })

  it('ignores a small wobble and reaches full before the edge', () => {
    const out = { x: 0, y: 0 }
    const rest = createRest()
    shapeStick(0, 0, rest, 0, out)
    expect(shapeStick(0.1, 0.05, rest, 0.1, out)).toEqual({ x: 0, y: 0 })
    expect(shapeStick(0.95, 0, rest, 0.2, out).x).toBe(1)
    // Speed grows from zero past the dead zone, with no jump.
    expect(shapeStick(0.15, 0, rest, 0.3, out).x).toBeLessThan(0.05)
  })

  it('a worn stick that rests off centre reads zero, from the first reading', () => {
    const out = { x: 0, y: 0 }
    const rest = createRest()
    expect(shapeStick(0.22, -0.1, rest, 0, out)).toEqual({ x: 0, y: 0 })
    expect(shapeStick(0.23, -0.1, rest, 0.1, out)).toEqual({ x: 0, y: 0 })
    expect(shapeStick(1, 0, rest, 0.2, out).x).toBeGreaterThan(0.8)
  })

  it('learns drift that starts later, but not a stick that is being held', () => {
    const out = { x: 0, y: 0 }
    const rest = createRest()
    shapeStick(0, 0, rest, 0, out)
    for (let t = 0.1; t < 2; t += DT) shapeStick(0.2, 0, rest, t, out)
    expect(out).toEqual({ x: 0, y: 0 })
    for (let t = 2; t < 6; t += DT) shapeStick(0.8, 0, rest, t, out)
    expect(out.x).toBeGreaterThan(0.5)
    for (let t = 6; t < 9; t += DT) shapeStick(0.25 + 0.02 * Math.sin(t * 9), 0, rest, t, out)
    expect(rest.x).toBeCloseTo(0.2, 5)
  })

  it('names the buttons that are on the controller in hand', () => {
    expect(padFamily('Xbox Wireless Controller Extended Gamepad')).toBe('xbox')
    expect(padFamily('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)')).toBe(
      'playstation',
    )
    expect(padFamily('DualSense Wireless Controller Extended Gamepad')).toBe('playstation')
    expect(padFamily('Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)')).toBe(
      'nintendo',
    )
    expect(padFamily('8BitDo Ultimate')).toBe('other')
    const play4 = padMap('playstation')
    expect(play4.find((row) => row.does === 'Play or pause')?.keys).toBe('✕')
    expect(play4.find((row) => row.does === 'Hold to rewind')?.keys).toBe('L2')
    expect(padMap('xbox').find((row) => row.does === 'Previous or next play')?.keys).toBe('LB / RB')
  })
})

describe('the on-screen button map', () => {
  it('says how to connect one until a controller is on', () => {
    const html = renderToStaticMarkup(createElement(PadHelp, { onClose: () => undefined }))
    expect(html).toContain('Bluetooth settings')
    expect(html).toContain('Press any button')
    expect(html).toContain('Hold to rewind')
  })
})

describe('the page’s controller reader', () => {
  function listen() {
    const pressed: [PadButton, boolean][] = []
    let lost = 0
    const off = subscribePad({
      press: (button, repeat) => pressed.push([button, repeat]),
      lost: () => (lost += 1),
    })
    return { pressed, lost: () => lost, off }
  }

  it('presses once, repeats while held, and says when the controller goes', () => {
    const got = listen()
    pollPads([raw({})], 0, 0)
    expect(padInfo()).toEqual({ connected: true, family: 'xbox' })
    pollPads([raw({ down: [15], axes: [0, -1, 0, 0] })], 0.1, DT)
    pollPads([raw({ down: [15], axes: [0, -1, 0, 0] })], 0.2, DT)
    expect(got.pressed).toEqual([['right', false]])
    pollPads([raw({ down: [15], axes: [0, -1, 0, 0] })], 0.55, DT)
    expect(got.pressed).toEqual([
      ['right', false],
      ['right', true],
    ])
    expect(padReading.left.y).toBe(1)
    pollPads([], 0.6, DT)
    expect(got.lost()).toBe(1)
    // A stick held as the battery died must not keep running him.
    expect(padReading.left.y).toBe(0)
    expect(padInfo().connected).toBe(false)
    got.off()
  })

  it('does not take the press that wakes it up as a command', () => {
    const got = listen()
    pollPads([raw({ down: [0] })], 0, 0)
    expect(got.pressed).toEqual([])
    pollPads([raw({})], 0.1, DT)
    pollPads([raw({ down: [0] })], 0.2, DT)
    expect(got.pressed).toEqual([['south', false]])
    pollPads([], 0.3, DT)
    got.off()
  })

  it('a bumper held while the next play loads does not skip another play', () => {
    const quiet = { addEventListener: vi.fn(), removeEventListener: vi.fn() }
    vi.stubGlobal('window', { ...quiet, setInterval: vi.fn(), clearInterval: vi.fn() })
    vi.stubGlobal('document', { ...quiet, hidden: false })
    const first = listen()
    pollPads([raw({})], 0, 0)
    pollPads([raw({ down: [5] })], 0.1, DT)
    expect(first.pressed).toEqual([['rb', false]])
    // The viewer lets go of the controller and takes it up again for the new play.
    first.off()
    const second = listen()
    pollPads([raw({ down: [5] })], 0.2, DT)
    expect(second.pressed).toEqual([])
    pollPads([raw({})], 0.3, DT)
    pollPads([raw({ down: [5] })], 0.4, DT)
    expect(second.pressed).toEqual([['rb', false]])
    pollPads([], 0.5, DT)
    second.off()
    vi.unstubAllGlobals()
  })

  it('hands over to whichever controller was touched last', () => {
    const got = listen()
    const other = raw({ index: 1, id: 'DualSense Wireless Controller', down: [] })
    pollPads([raw({}), other], 0, 0)
    pollPads([raw({}), { ...other, buttons: raw({ down: [0] }).buttons }], 0.1, DT)
    expect(padInfo().family).toBe('playstation')
    expect(got.pressed).toEqual([['south', false]])
    // The first one going away is not a disconnect: it was not in use.
    pollPads([other], 0.2, DT)
    expect(got.lost()).toBe(0)
    pollPads([], 0.3, DT)
    got.off()
  })
})

describe('running a player by hand', () => {
  it('takes over from exactly where he is, and leaves the others on the drawn play', () => {
    const before: PlayerPose[] = []
    const pose = (i: number, t: number): PlayerPose => {
      const out = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, speed: 0 }
      samplePlayer(play, i, t, 1, out)
      poseRun(play, i, t, out)
      return out
    }
    for (let i = 0; i < play.count; i += 1) before.push(pose(i, 1.5))
    const drawn = pose(safety, 1)
    driveRun({ play, index: safety, fromT: 1, t: 1 + DT, dt: DT }, go(1))
    const first = pose(safety, 1)
    expect(first.x).toBeCloseTo(drawn.x, 5)
    expect(first.y).toBeCloseTo(drawn.y, 5)
    drive(safety, 1 + DT, 0.5 - DT, go(1))
    for (let i = 0; i < play.count; i += 1) {
      const after = pose(i, 1.5)
      const moved = Math.hypot(after.x - (before[i]?.x ?? 0), after.y - (before[i]?.y ?? 0))
      if (i === safety) expect(moved).toBeGreaterThan(0.2)
      else expect(moved).toBe(0)
    }
    // Before the takeover he is on the drawn play.
    expect(isRunning(play, safety, 0.9)).toBe(false)
  })

  it('gets up to a football player’s speed and no more', () => {
    const top = topSpeed('S')
    let s: RunSample = { ...createSample(), x: 20, y: 26 }
    for (let t = 0; t < 0.5; t += DT) s = stepRun(s, go(1), top, DT)
    expect(speed(s)).toBeGreaterThan(3)
    expect(speed(s)).toBeLessThan(5.5)
    for (let t = 0; t < 2.5; t += DT) s = stepRun(s, go(1), top, DT)
    expect(speed(s)).toBeCloseTo(top, 1)
    expect(topSpeed('NT')).toBeLessThan(topSpeed('WR'))
    // Half a push is about half the pace.
    let half: RunSample = { ...createSample(), x: 20, y: 26 }
    for (let t = 0; t < 3; t += DT) half = stepRun(half, go(0.5), top, DT)
    expect(speed(half)).toBeCloseTo(top / 2, 1)
  })

  it('backpedals facing the same way, shuffles slower, and curves when pushed to a side', () => {
    const top = topSpeed('S')
    const run = (steer: Steer, seconds: number) => {
      let s: RunSample = { ...createSample(), x: 60, y: 26 }
      for (let t = 0; t < seconds; t += DT) s = stepRun(s, steer, top, DT)
      return s
    }
    const back = run(go(1, 180), 1.5)
    expect(Math.abs(back.heading)).toBeLessThan(0.01)
    expect(back.x).toBeLessThan(54)
    expect(speed(back)).toBeLessThan(top * 0.7)
    const right = run(go(1, -45), 1)
    expect(right.heading).toBeLessThan(-0.5)
    expect(right.heading).toBeGreaterThan(-3)
    expect(run(go(1, 45), 1).heading).toBeCloseTo(-right.heading, 5)
    // A sprinter turns wider than a walker.
    expect(Math.abs(run(go(0.4, 45), 1).turn)).toBeGreaterThan(0.4)
  })

  it('runs the way the stick points in the cameras that are not his eyes', () => {
    let s: RunSample = { ...createSample(), x: 60, y: 26 }
    for (let t = 0; t < 1; t += DT) s = stepRun(s, go(1, 180, 'field'), 9, DT)
    expect(s.x).toBeLessThan(57)
    expect(Math.abs(Math.abs(s.heading) - Math.PI)).toBeLessThan(0.1)
  })

  it('stays on the field', () => {
    for (const degrees of [0, 90, 180, 270]) {
      let s: RunSample = { ...createSample(), x: 60, y: 26 }
      for (let t = 0; t < 15; t += DT) s = stepRun(s, go(1, degrees, 'field'), 9, DT)
      expect(s.x).toBeGreaterThan(0)
      expect(s.x).toBeLessThan(FIELD_LENGTH)
      expect(s.y).toBeGreaterThan(0)
      expect(s.y).toBeLessThan(FIELD_WIDTH)
      expect(speed(s)).toBeLessThan(1)
    }
  })

  it('slows to a stop when the stick is let go, and stands there', () => {
    let t = drive(safety, 0.5, 1, go(1))
    expect(speed(at(t))).toBeGreaterThan(4)
    t = drive(safety, t, 1, stop)
    expect(speed(at(t))).toBeLessThan(0.05)
    const stood = at(t)
    t = drive(safety, t, 0.5, stop)
    expect(at(t).x).toBeCloseTo(stood.x, 5)
  })

  it('does nothing until the stick is pushed', () => {
    drive(safety, 0, 1, stop)
    expect(freeRun.play).toBeNull()
  })

  it('rewinds along the run, replays it, and a new push replaces what came after', () => {
    const end = drive(safety, 0.5, 1.5, go(1))
    const middle = at(1.2)
    const last = at(end)
    for (let t = end; t > 1.2; t -= 4 * DT)
      driveRun(
        { play, index: safety, fromT: t, t: Math.max(1.2, t - 4 * DT), dt: DT },
        go(1), // Still leaning on the stick: a rewind only reads.
      )
    expect(at(1.2).x).toBeCloseTo(middle.x, 6)
    expect(at(end).x).toBeCloseTo(last.x, 6)
    // Hands off: the same run again.
    drive(safety, 1.2, end - 1.2, stop)
    expect(at(end).x).toBeCloseTo(last.x, 6)
    // Hands on: a different run from here, joined to the old one.
    drive(safety, 1.2, 0.5, go(1, 180))
    expect(at(1.2).x).toBeCloseTo(middle.x, 2)
    expect(Math.hypot(at(end).x - last.x, at(end).y - last.y)).toBeGreaterThan(1)
  })

  it('has no jumps anywhere in a run with changes of direction', () => {
    let t = drive(safety, 0.5, 0.6, go(1))
    t = drive(safety, t, 0.6, go(1, 90))
    t = drive(safety, t, 0.6, go(1, 180))
    t = drive(safety, t, 0.4, stop)
    for (let k = 1; k < freeRun.samples.length; k += 1) {
      const a = freeRun.samples[k - 1] as RunSample
      const b = freeRun.samples[k] as RunSample
      expect(b.t).toBeGreaterThan(a.t)
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(0.2)
      expect(b.phase).toBeGreaterThanOrEqual(a.phase)
    }
    expect(at(t).t).toBeCloseTo(t, 5)
  })

  it('walks around a stopped play, then settles', () => {
    for (let k = 0; k < 60; k += 1)
      driveRun({ play, index: safety, fromT: 1, t: 1, dt: DT }, go(0.5))
    const drawn = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, speed: 0 }
    samplePlayer(play, safety, 1, 1, drawn)
    expect(Math.hypot(at(1).x - drawn.x, at(1).y - drawn.y)).toBeGreaterThan(1.5)
    expect(freeRun.strolling).toBe(true)
    for (let k = 0; k < 90; k += 1) driveRun({ play, index: safety, fromT: 1, t: 1, dt: DT }, stop)
    expect(freeRun.strolling).toBe(false)
    expect(freeRun.samples).toHaveLength(1)
    // Stopping the play mid-run holds his stride. He does not coast.
    clearRun()
    const t = drive(safety, 1, 1, go(1))
    const held = at(t)
    driveRun({ play, index: safety, fromT: t, t, dt: DT }, stop)
    expect(at(t)).toEqual(held)
  })

  it('fast forward fills in the time it skips', () => {
    driveRun({ play, index: safety, fromT: 1, t: 1 + DT, dt: DT }, go(1))
    driveRun({ play, index: safety, fromT: 1 + DT, t: 3, dt: DT }, go(1))
    expect(speed(at(3))).toBeCloseTo(topSpeed('S'), 0)
    expect(freeRun.samples.length).toBeGreaterThan(100)
  })

  it('steers one player at a time, and a new play starts clean', () => {
    drive(safety, 1, 0.5, go(1))
    drive(qb, 1.5, 0.2, go(1))
    expect(freeRun.index).toBe(qb)
    expect(isRunning(play, safety, 1.6)).toBe(false)
    const other = compilePlay(checked.ok ? checked.play : (null as never))
    driveRun({ play: other, index: qb, fromT: 0, t: DT, dt: DT }, stop)
    expect(freeRun.play).toBeNull()
  })

  it('moves his legs at his real speed, carrying on from the drawn stride', () => {
    const gait: GaitSample = { phase: 0, speed: 0, vx: 0, vy: 0, turn: 0, moved: 0 }
    sampleGait(gaitOf(play), safety, 1, gait)
    const drawnPhase = gait.phase
    const t = drive(safety, 1, 1.2, go(1))
    gaitRun(play, safety, 1, gait)
    expect(gait.phase).toBeCloseTo(drawnPhase, 5)
    gaitRun(play, safety, t, gait)
    expect(gait.speed).toBeCloseTo(speed(at(t)), 5)
    expect(gait.phase).toBeGreaterThan(drawnPhase + 4)
  })
})

describe('the ball with a hand-run player', () => {
  const ball = play.ball
  const pass = [...ball.kind].findIndex(
    (kind, k) => kind === 1 && play.positions[ball.from[k] ?? 0] !== 'C',
  )
  const target = ball.to[pass] ?? -1
  const thrown = ball.t0[pass] ?? 0
  const arrives = ball.t1[pass] ?? 0
  const out: BallPose = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, carrierIndex: -1 }

  it('is left to the drawn play when nobody has been taken over', () => {
    expect(ballRun(play, 1, { ...out })).toBe(false)
  })

  it('hits the turf when the receiver runs himself out of the throw', () => {
    beginRun(play, target, 0.1)
    drive(target, 0.1, arrives + 1 - 0.1, go(1, 180, 'field'))
    const spot = at(arrives)
    expect(
      Math.hypot(spot.x - (ball.x1[pass] ?? 0), spot.y - (ball.y1[pass] ?? 0)),
    ).toBeGreaterThan(CATCH_REACH)
    const flying = { ...out }
    expect(ballRun(play, (thrown + arrives) / 2, flying)).toBe(true)
    expect(flying.carrierIndex).toBe(-1)
    const dead = { ...out }
    ballRun(play, arrives + 0.9, dead)
    expect(dead.carrierIndex).toBe(-1)
    expect(dead.z).toBeLessThan(0.2)
    expect(dead.vx).toBe(0)
  })

  it('is caught when he is there', () => {
    // Taken over an instant before it arrives, he is still where the play drew him.
    beginRun(play, target, arrives - 0.02)
    drive(target, arrives - 0.02, 0.3, go(0.2))
    const caught = { ...out }
    ballRun(play, arrives + 0.2, caught)
    expect(caught.carrierIndex).toBe(target)
    expect(Math.hypot(caught.x - at(arrives + 0.2).x, caught.y - at(arrives + 0.2).y)).toBeLessThan(
      1,
    )
  })

  it('leaves a scrambling quarterback’s hand from where he is', () => {
    drive(qb, 0.6, thrown - 0.6 + 0.02, go(1, 90, 'field'))
    const spot = at(thrown)
    const loose = { ...out }
    ballRun(play, thrown + 0.001, loose)
    expect(Math.hypot(loose.x - spot.x, loose.y - spot.y)).toBeLessThan(0.6)
    ballRun(play, arrives - 1e-4, loose)
    expect(Math.hypot(loose.x - (ball.x1[pass] ?? 0), loose.y - (ball.y1[pass] ?? 0))).toBeLessThan(
      0.1,
    )
  })

  it('is snapped to the quarterback wherever he has walked', () => {
    const start = ball.t0[0] ?? 0
    for (let k = 0; k < 60; k += 1)
      driveRun({ play, index: qb, fromT: start, t: start, dt: DT }, go(0.6, 90, 'field'))
    const snapAt = [...ball.kind].findIndex((kind) => kind === 1)
    const t = drive(qb, start, (ball.t1[snapAt] ?? 0) - start + 0.05, stop)
    const got = { ...out }
    ballRun(play, t, got)
    expect(got.carrierIndex).toBe(qb)
    expect(Math.hypot(got.x - at(t).x, got.y - at(t).y)).toBeLessThan(0.5)
  })
})

describe('looking around with the right stick', () => {
  const hold = (x: number, y: number, seconds: number, from = 0) => {
    for (let t = 0; t < seconds; t += DT) stickLook(x, y, from + t, DT)
  }

  it('turns the head to its limit and back to straight ahead', () => {
    hold(1, 0, 0.6)
    expect(lookState.yaw).toBeCloseTo(-LOOK_YAW_LIMIT, 1)
    expect(lookNeedsFrame()).toBe(true)
    hold(0, 0, 1.2)
    expect(lookState.yaw).toBe(0)
    expect(lookState.stick).toBe(false)
    expect(lookNeedsFrame()).toBe(false)
  })

  it('looks partway for part of a push', () => {
    hold(0.5, 0, 0.8)
    expect(Math.abs(lookState.yaw)).toBeGreaterThan(0.2 * LOOK_YAW_LIMIT)
    expect(Math.abs(lookState.yaw)).toBeLessThan(0.6 * LOOK_YAW_LIMIT)
  })

  it('stays where it is left with Hold look on', () => {
    setHoldLook(true, 0)
    hold(-1, 0, 0.3)
    const left = lookState.yaw
    expect(left).toBeGreaterThan(0.5)
    hold(0, 0, 2)
    expect(lookState.yaw).toBe(left)
    expect(lookNeedsFrame()).toBe(false)
  })

  it('leaves a finger drag and an untouched stick alone', () => {
    lookState.yaw = 0.4
    hold(0, 0, 0.5)
    expect(lookState.yaw).toBe(0.4)
    lookState.dragging = true
    hold(1, 0, 0.5)
    expect(lookState.yaw).toBe(0.4)
  })

  it('adds to Look with phone instead of fighting it', () => {
    lookState.gyroOn = true
    lookState.gyroYaw = 0.3
    hold(1, 0, 0.5)
    expect(lookState.dragYaw).toBeLessThan(-1)
    expect(lookState.yaw).toBeCloseTo(0.3 + lookState.dragYaw, 5)
  })
})

describe('which way the left stick runs him', () => {
  const steer = (x: number, y: number, mode: 'pov' | 'broadcast' | 'topdown', yaw = 0) =>
    readSteer(x, y, mode, yaw, go(0))

  it('is ahead and to his sides in POV', () => {
    expect(steer(0, 1, 'pov')).toMatchObject({ power: 1, angle: -0, frame: 'body' })
    expect(steer(1, 0, 'pov').angle).toBeCloseTo(-Math.PI / 2, 5)
  })

  it('is up and across the picture from the other cameras', () => {
    // From above, up the screen is downfield (+x) and right is -y.
    expect(steer(0, 1, 'topdown').angle).toBeCloseTo(0, 5)
    expect(steer(1, 0, 'topdown').angle).toBeCloseTo(-Math.PI / 2, 5)
    // From the sideline, right is downfield and up is across the field (+y).
    expect(steer(1, 0, 'broadcast').angle).toBeCloseTo(0, 5)
    expect(steer(0, 1, 'broadcast').angle).toBeCloseTo(Math.PI / 2, 5)
    expect(steer(0, 1, 'broadcast', 60).angle).toBeCloseTo((150 * Math.PI) / 180, 5)
  })
})

describe('the triggers', () => {
  const tick = (seconds: number) => {
    for (let t = 0; t < seconds - 1e-9; t += DT) advanceClock(DT)
  }

  it('go faster the harder they are pulled, up to 4 times', () => {
    expect(shuttleRate(0, 0)).toBe(0)
    expect(shuttleRate(0.1, 0)).toBeGreaterThan(-1)
    expect(shuttleRate(1, 0)).toBe(-SHUTTLE_MAX)
    expect(shuttleRate(0, 0.1)).toBeGreaterThan(1)
    expect(shuttleRate(0, 1)).toBe(SHUTTLE_MAX)
  })

  it('rewind and let go: a running play plays on', () => {
    clockState.playingRef.current = true
    clockState.tRef.current = 3
    shuttleClock(-4)
    tick(0.5)
    expect(clockState.tRef.current).toBeCloseTo(1, 1)
    shuttleClock(0)
    expect(clockState.playingRef.current).toBe(true)
    tick(0.5)
    expect(clockState.tRef.current).toBeCloseTo(1.5, 1)
  })

  it('a paused play stays paused, and one that had run out plays on', () => {
    clockState.tRef.current = 2
    shuttleClock(-4)
    tick(0.25)
    shuttleClock(0)
    expect(clockState.playingRef.current).toBe(false)
    clockState.tRef.current = 4
    shuttleClock(-4)
    tick(0.25)
    shuttleClock(0)
    expect(clockState.playingRef.current).toBe(true)
  })

  it('stop at both ends', () => {
    clockState.playingRef.current = true
    shuttleClock(4)
    tick(3)
    expect(clockState.tRef.current).toBe(4)
    shuttleClock(0)
    expect(clockState.playingRef.current).toBe(false)
    shuttleClock(-4)
    tick(3)
    expect(clockState.tRef.current).toBe(0)
  })
})

describe('the buttons in the viewer', () => {
  function actions(over: Partial<PadActions> = {}) {
    return {
      stepPlay: vi.fn(),
      toggleHelp: vi.fn(),
      helpOpen: () => false,
      say: vi.fn(),
      ...over,
    }
  }
  const press = (button: PadButton, a: PadActions = actions(), reading = createReading()) =>
    pressPlayPad(button, false, reading, play, a)

  it('plays, pauses, replays and steps', () => {
    press('south')
    expect(clockState.playingRef.current).toBe(true)
    press('south')
    expect(clockState.playingRef.current).toBe(false)
    clockState.tRef.current = 2
    press('right')
    expect(clockState.tRef.current).toBeCloseTo(2.1, 5)
    press('left')
    press('left')
    expect(clockState.tRef.current).toBeCloseTo(1.9, 5)
    press('west')
    expect(clockState.tRef.current).toBe(0)
    expect(clockState.playingRef.current).toBe(true)
  })

  it('goes round the cameras and switches players', () => {
    press('north')
    expect(cameraState.mode).toBe('broadcast')
    press('north')
    press('north')
    expect(cameraState.mode).toBe('pov')
    press('up')
    const teammate = cameraState.attached
    expect(play.teams[teammate]).toBe('offense')
    expect(teammate).not.toBe(qb)
    press('down')
    expect(play.teams[cameraState.attached]).toBe('defense')
    selectMode('pov', qb)
  })

  it('goes to the next and previous play once per press', () => {
    const stepPlay = vi.fn()
    const a = actions({ stepPlay })
    press('rb', a)
    pressPlayPad('rb', true, createReading(), play, a)
    press('lb', a)
    expect(stepPlay.mock.calls).toEqual([[1], [-1]])
  })

  it('goes back to the drawn route, and closes the button map first', () => {
    drive(safety, 1, 0.5, go(1))
    const open = actions({ helpOpen: () => true })
    press('east', open)
    expect(open.toggleHelp).toHaveBeenCalled()
    expect(freeRun.play).toBe(play)
    press('east')
    expect(freeRun.play).toBeNull()
  })

  it('slow motion is a click of the left stick, but not while running with it', () => {
    const running = createReading()
    running.left.y = 1
    press('ls', actions(), running)
    expect(clockState.rateRef.current).toBe(1)
    press('ls')
    expect(clockState.rateRef.current).toBe(SLOW_RATE)
    press('view')
    expect(clockState.rateRef.current).toBe(1)
  })
})

describe('next and previous play', () => {
  const plays = ['a', 'b', 'c'].map((id) => ({ id, name: id.toUpperCase() }))

  it('follows the list the play was opened from and stops at its ends', () => {
    rememberPlayOrder('Red zone', plays)
    const order = playOrderFor('b')
    expect(order?.label).toBe('Red zone')
    expect(stepPlay(order, 'b', 1)).toEqual({ play: plays[2], at: 3, of: 3 })
    expect(stepPlay(order, 'b', -1)).toEqual({ play: plays[0], at: 1, of: 3 })
    expect(stepPlay(order, 'c', 1)).toBeNull()
    expect(playOrderFor('elsewhere')).toBeNull()
    expect(stepPlay(null, 'b', 1)).toBeNull()
  })

  it('falls back to the play’s own side of the book', () => {
    const row = (id: string, side: 'offense' | 'defense') => ({
      id,
      side,
      name: id,
      team_id: 't',
      current_version: 1,
      default_look_id: null,
      updated_at: '',
      published_at: null,
    })
    const order = orderFromRows(
      [row('a', 'offense'), row('d', 'defense'), row('b', 'offense')],
      'b',
    )
    expect(order.plays.map((p) => p.id)).toEqual(['a', 'b'])
  })
})

describe('film clips from the controller', () => {
  function clip(over: Partial<ClipVideo> = {}) {
    const video = {
      currentTime: 5,
      duration: 8,
      paused: true,
      ended: false,
      seeking: false,
      playbackRate: 1,
      muted: false,
      play: vi.fn(() => {
        video.paused = false
        return Promise.resolve()
      }),
      pause: vi.fn(() => {
        video.paused = true
      }),
      ...over,
    }
    return video
  }

  it('rewinds by stepping back, then plays on if it was playing', () => {
    const video = clip({ paused: false })
    const state = createClipShuttle()
    for (let k = 0; k < 60; k += 1) shuttleClip(video, state, -2, DT, 1)
    expect(video.currentTime).toBeCloseTo(3, 1)
    expect(video.paused).toBe(true)
    shuttleClip(video, state, 0, DT, 1)
    expect(video.paused).toBe(false)
  })

  it('waits for the last picture before asking for another', () => {
    const video = clip({ seeking: true })
    const state = createClipShuttle()
    shuttleClip(video, state, -4, 0.1, 1)
    expect(video.currentTime).toBe(5)
  })

  it('fast forwards a paused clip and leaves it paused at its own speed', () => {
    const video = clip()
    const state = createClipShuttle()
    shuttleClip(video, state, 3, DT, 0.5)
    expect(video.paused).toBe(false)
    expect(video.playbackRate).toBe(3)
    shuttleClip(video, state, 0, DT, 0.5)
    expect(video.paused).toBe(true)
    expect(video.playbackRate).toBe(0.5)
  })

  it('uses the same buttons as the viewer', () => {
    const video = clip()
    const a = {
      video: () => video,
      rate: 1,
      setRate: vi.fn(),
      toggle: vi.fn(),
      step: vi.fn(),
      stepClip: vi.fn(),
    }
    for (const b of ['south', 'right', 'rb', 'lb', 'view', 'west'] as const)
      pressClipPad(b, false, a)
    expect(a.toggle).toHaveBeenCalledOnce()
    expect(a.step).toHaveBeenCalledWith(1)
    expect(a.stepClip.mock.calls).toEqual([[1], [-1]])
    expect(a.setRate).toHaveBeenCalledWith(0.5)
    expect(video.currentTime).toBe(0)
  })
})
