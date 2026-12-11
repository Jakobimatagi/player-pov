import { beforeEach, describe, expect, it } from 'vitest'
import { cameraState, detachPlayer, startAsPlayer } from '../src/camera/cameraState'
import {
  POV_FOV,
  POV_MAX_FOV,
  createCameraClock,
  createRigState,
  povFov,
  resolveAttached,
  stepRig,
  tickCameraClock,
  type RigInput,
} from '../src/camera/modes'
import { diagramDraft } from '../src/diagram/draftPreview'
import { blankDiagram } from '../src/diagram/model'
import { applyPreset, findPreset } from '../src/diagram/presets'
import { compilePlay } from '../src/play/compile'
import { compileSource } from '../src/play/compileSource'
import { yardsToWorld } from '../src/play/coords'
import { wrapAngle } from '../src/play/facing'
import { samplePlayer } from '../src/play/sample'
import type { Leg, LookSource, PlaySource } from '../src/play/sourceTypes'
import type { CompiledPlay, PlayerPose, Position } from '../src/play/types'
import { playClockKey } from '../src/play/usePlay'
import { clockState, openPlayClock } from '../src/playback/clockState'

const DEG = 180 / Math.PI

function play(players: PlaySource['players'], look: LookSource, duration = 3): CompiledPlay {
  const source: PlaySource = {
    sourceVersion: 1,
    id: 'unit',
    name: 'Unit',
    side: 'offense',
    ballSpot: { yardLine: 25, hash: 'M' },
    duration,
    players,
    ball: { snap: 'shotgun', segments: [{ kind: 'carried', t0: 0, t1: duration, carrier: 'qb' }] },
    adjustments: [],
  }
  const result = compileSource(source, look)
  expect(result.errors).toEqual([])
  return compilePlay(result.play)
}

function offense(slot: string, position: Position, legs: Leg[], dx = -1, dy = 0) {
  return { slot, position, jersey: 10, face: 0, align: { dx, dy }, legs }
}

function defenseLook(legs: Leg[], dx = 7): LookSource {
  return {
    id: 'unit-look',
    name: 'Unit look',
    side: 'defense',
    players: [{ slot: 'cb', position: 'CB', jersey: 21, face: 180, align: { dx, dy: 0 }, legs }],
  }
}

/** Plays the clock forward at 60 fps and returns every heading, in degrees. */
function headings(compiled: CompiledPlay, slot: string): number[] {
  const index = compiled.ids.indexOf(slot)
  expect(index).toBeGreaterThanOrEqual(0)
  const out: PlayerPose = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, speed: 0 }
  const dt = 1 / 60
  const list: number[] = []
  samplePlayer(compiled, index, 0, -1, out)
  for (let t = 0; t <= compiled.meta.duration + 1e-9; t += dt) {
    samplePlayer(compiled, index, t, dt, out)
    list.push(out.heading * DEG)
  }
  return list
}

/** Largest turn away from a facing, in degrees. */
function maxOff(list: number[], facingDeg: number): number {
  return Math.max(...list.map((h) => Math.abs(wrapAngle((h - facingDeg) / DEG)) * DEG))
}

describe('backward legs keep facing the line', () => {
  it('a quarterback on a 5-yard drop keeps facing downfield', () => {
    const compiled = play(
      [offense('qb', 'QB', [{ to: { dx: -5, dy: 0 }, speed: 5 }])],
      defenseLook([]),
    )
    expect(maxOff(headings(compiled, 'qb'), 0)).toBeLessThan(1)
  })

  it('a tackle in a pass set keeps facing the rush', () => {
    const compiled = play(
      [
        offense('qb', 'QB', []),
        offense('lt', 'LT', [{ to: { dx: -2, dy: 1 }, speed: 2.5 }], -0.5, 4),
      ],
      defenseLook([]),
    )
    expect(maxOff(headings(compiled, 'lt'), 0)).toBeLessThan(1)
  })

  it('a corner backpedalling 5 yards keeps facing the offense', () => {
    const compiled = play(
      [offense('qb', 'QB', [])],
      defenseLook([{ to: { dx: 5, dy: 0 }, speed: 4 }]),
    )
    expect(maxOff(headings(compiled, 'cb'), 180)).toBeLessThan(1)
  })

  it('a quarterback who drops then rolls out turns toward the rollout after the drop', () => {
    const compiled = play(
      [
        offense('qb', 'QB', [
          { to: { dx: -4, dy: 0 }, speed: 5 },
          { to: { dx: 0, dy: -8 }, speed: 5 },
        ]),
      ],
      defenseLook([]),
      3,
    )
    const list = headings(compiled, 'qb')
    // Through the drop (0.8 s) he still faces downfield.
    expect(maxOff(list.slice(0, 48), 0)).toBeLessThan(1)
    // On the rollout to his right he turns to run.
    expect(Math.abs(wrapAngle(((list[100] ?? 0) + 90) / DEG) * DEG)).toBeLessThan(15)
  })

  it('a receiver on a comeback still turns back toward the ball', () => {
    const compiled = play(
      [
        offense('qb', 'QB', []),
        offense(
          'x',
          'WR',
          [
            { to: { dx: 12, dy: 0 }, speed: 6.5 },
            { to: { dx: -3, dy: 1 }, speed: 5 },
          ],
          -1,
          20,
        ),
      ],
      defenseLook([]),
      3,
    )
    expect(maxOff(headings(compiled, 'x'), 0)).toBeGreaterThan(120)
  })

  it('a deep bail longer than 10 yards turns and runs', () => {
    const compiled = play(
      [offense('qb', 'QB', [])],
      defenseLook([{ to: { dx: 15, dy: 0 }, speed: 6 }]),
      3,
    )
    const list = headings(compiled, 'cb')
    // Halfway down the 2.5 s bail he runs facing his own end zone.
    expect(Math.abs(wrapAngle((list[75] ?? 0) / DEG) * DEG)).toBeLessThan(15)
  })

  it('a drawn back setting back in pass pro faces the rush', () => {
    const offensePreset = findPreset('trips-rt')
    if (offensePreset == null) throw new Error('missing preset')
    const drawn = applyPreset(blankDiagram(), offensePreset)
    const draft0 = diagramDraft(drawn, { ourSide: 'offense', name: 'Draft' })
    if (!draft0.ok) throw new Error(draft0.error)
    const rbIndex = draft0.source.players.findIndex((p) => p.slot === 'rb')
    const offenseTokens = drawn.players.filter((p) => p.side === 'offense')
    const rb = offenseTokens[rbIndex]
    if (rb == null) throw new Error('no back')
    const d = {
      ...drawn,
      lines: [
        ...drawn.lines,
        {
          id: 'pass-pro',
          playerId: rb.id,
          type: 'block' as const,
          points: [{ x: rb.x, y: rb.y + 2 / 32 }],
          color: rb.color,
        },
      ],
    }
    const draft = diagramDraft(d, { ourSide: 'offense', name: 'Draft' })
    if (!draft.ok) throw new Error(draft.error)
    const back = draft.source.players.find((p) => p.slot === 'rb')
    expect(back?.legs[0]?.face).toBe(0)
    const result = compileSource(draft.source, draft.look)
    expect(result.errors).toEqual([])
    expect(maxOff(headings(compilePlay(result.play), 'rb'), 0)).toBeLessThan(1)
  })
})

function rigInput(patch: Partial<RigInput> = {}): RigInput {
  return {
    now: 10,
    dt: 0.016,
    playT: 0,
    prevPlayT: 0,
    mode: 'pov',
    attached: -1,
    povSubject: -1,
    qbIndex: 0,
    count: 2,
    xy: new Float32Array([30, 26.67, 40, 10]),
    headingArr: new Float32Array([0, Math.PI / 2]),
    ballX: 35,
    ballY: 26.67,
    ballZ: 0,
    ballCarrier: -1,
    viewWidth: 1600,
    viewHeight: 900,
    transitionUntil: 0,
    ...patch,
  }
}

describe('Escape in POV keeps the same player', () => {
  beforeEach(() => {
    cameraState.mode = 'broadcast'
    cameraState.attached = -1
    cameraState.watchAs = -1
    cameraState.lockedTo = -1
    cameraState.povSubject = -1
  })

  it('looks through the POV subject, not the QB, once nobody is attached', () => {
    startAsPlayer(1, 0)
    detachPlayer()
    expect(cameraState.attached).toBe(-1)
    expect(cameraState.povSubject).toBe(1)
    const input = rigInput({ attached: cameraState.attached, povSubject: cameraState.povSubject })
    expect(resolveAttached(input)).toBe(1)
    const state = createRigState()
    stepRig(state, input)
    // The eye sits on player 1 at (40, 10), facing +y, not on the QB at (30, 26.67).
    const eye = yardsToWorld(40, 10.15, 1.75, { x: 0, y: 0, z: 0 })
    expect(state.x).toBeCloseTo(eye.x, 3)
    expect(state.z).toBeCloseTo(eye.z, 3)
  })

  it('falls back to the QB when no subject is set', () => {
    expect(resolveAttached(rigInput({ povSubject: -1 }))).toBe(0)
    expect(resolveAttached(rigInput({ povSubject: 7 }))).toBe(0)
  })
})

describe('a new play starts paused at its start', () => {
  beforeEach(() => {
    clockState.tRef.current = 0
    clockState.playingRef.current = false
    clockState.wasPlayingRef.current = false
    clockState.durationRef.current = 0
    clockState.startRef.current = 0
    clockState.playKeyRef.current = ''
    clockState.invalidateRef.current = () => undefined
  })

  it('resets time and pauses when the play changes', () => {
    openPlayClock('id:a', 0, 4)
    clockState.tRef.current = 2.6
    clockState.playingRef.current = true
    openPlayClock('id:b', -1.2, 5)
    expect(clockState.tRef.current).toBe(-1.2)
    expect(clockState.playingRef.current).toBe(false)
    expect(clockState.startRef.current).toBe(-1.2)
    expect(clockState.durationRef.current).toBe(5)
  })

  it('keeps its place when the same play mounts again', () => {
    openPlayClock('id:a', 0, 4)
    clockState.tRef.current = 2.6
    clockState.playingRef.current = true
    openPlayClock('id:a', 0, 4)
    expect(clockState.tRef.current).toBe(2.6)
    expect(clockState.playingRef.current).toBe(true)
  })

  it('keys the clock by play, not by scout look', () => {
    expect(playClockKey({ kind: 'id', playId: 'p1', lookId: 'x' })).toBe(
      playClockKey({ kind: 'id', playId: 'p1', lookId: 'y' }),
    )
    expect(playClockKey({ kind: 'id', playId: 'p1' })).not.toBe(
      playClockKey({ kind: 'id', playId: 'p2' }),
    )
    expect(playClockKey({ kind: 'draft', key: 'k' })).not.toBe(
      playClockKey({ kind: 'id', playId: 'k' }),
    )
  })
})

describe('the 30 Hz camera tier snaps on a scrub', () => {
  it('reports the whole jump when a scrub lands on a skipped frame', () => {
    const clock = createCameraClock()
    expect(tickCameraClock(clock, 1 / 30, 0, false)).toBe(true)
    // A frame the tier skips, where the scrub lands at 3 s.
    expect(tickCameraClock(clock, 1 / 120, 3, false)).toBe(false)
    expect(tickCameraClock(clock, 1 / 30, 3, false)).toBe(true)
    expect(clock.fromT).toBe(0)
    expect(clock.prevT).toBe(3)
  })

  it('snaps the POV camera on that jump', () => {
    const state = createRigState()
    const at = new Float32Array([30, 26.67, 40, 10])
    stepRig(state, rigInput({ xy: at, playT: 0, prevPlayT: 0 }))
    const moved = new Float32Array([60, 26.67, 40, 10])
    const clock = createCameraClock()
    tickCameraClock(clock, 1 / 30, 0, false)
    tickCameraClock(clock, 1 / 120, 3, false)
    tickCameraClock(clock, 1 / 30, 3, false)
    stepRig(
      state,
      rigInput({ xy: moved, now: 11, dt: clock.stepDt, playT: 3, prevPlayT: clock.fromT }),
    )
    const eye = yardsToWorld(60.15, 26.67, 1.75, { x: 0, y: 0, z: 0 })
    expect(state.x).toBeCloseTo(eye.x, 3)
  })

  it('steps every frame on smooth tiers', () => {
    const clock = createCameraClock()
    expect(tickCameraClock(clock, 1 / 120, 1, true)).toBe(true)
    expect(clock.stepDt).toBeCloseTo(1 / 120, 6)
    expect(clock.fromT).toBe(0)
  })
})

describe('portrait POV sees wider', () => {
  const hfov = (vfov: number, aspect: number) =>
    2 * Math.atan(Math.tan(vfov / DEG / 2) * aspect) * DEG

  it('keeps 75° on a laptop', () => {
    expect(povFov(1600, 900)).toBe(POV_FOV)
    expect(povFov(1440, 900)).toBe(POV_FOV)
  })

  it('opens a portrait phone from about 39° to about 67° across', () => {
    const aspect = 390 / 844
    expect(hfov(POV_FOV, aspect)).toBeLessThan(40)
    const fov = povFov(390, 844)
    expect(fov).toBe(POV_MAX_FOV)
    expect(hfov(fov, aspect)).toBeGreaterThan(65)
  })

  it('gives a portrait tablet 90° across', () => {
    expect(hfov(povFov(768, 1024), 768 / 1024)).toBeCloseTo(90, 3)
  })

  it('aims the rig at that FOV in POV', () => {
    const state = createRigState()
    stepRig(state, rigInput({ viewWidth: 390, viewHeight: 844 }))
    expect(state.fov).toBeCloseTo(POV_MAX_FOV, 3)
  })
})
