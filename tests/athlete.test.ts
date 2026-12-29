import { readFileSync } from 'node:fs'
import type { BufferGeometry } from 'three'
import { describe, expect, it } from 'vitest'
import { compilePlay } from '../src/play/compile'
import { buildGait, sampleGait, type GaitSample } from '../src/play/gait'
import { validatePlay } from '../src/play/load'
import type { CompiledPlay, Position } from '../src/play/types'
import {
  BONE,
  buildAthlete,
  buildOwnArms,
  jerseyPoint,
  JOINT,
  PART,
} from '../src/scene/athleteMesh'
import { athleteVisual } from '../src/scene/athleteVisual'
import {
  ballHands,
  createPoseInput,
  engagement,
  palm,
  POSE_SIZE,
  writeOwnArms,
  writePose,
} from '../src/scene/playerPose'

function samplePlay(): CompiledPlay {
  const text = readFileSync('public/plays/trips-right-vs-cover2.json', 'utf8')
  const parsed = validatePlay(JSON.parse(text) as unknown)
  if (!parsed.ok) throw new Error('sample play did not load')
  return compilePlay(parsed.play)
}

function facesOut(geometry: BufferGeometry): number {
  const p = geometry.getAttribute('position')
  const n = geometry.getAttribute('normal')
  const index = geometry.getIndex()
  let wrong = 0
  for (let i = 0; i < (index?.count ?? 0); i += 3) {
    const [a, b, c] = [index?.getX(i) ?? 0, index?.getX(i + 1) ?? 0, index?.getX(i + 2) ?? 0]
    const u = [p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a)] as const
    const v = [p.getX(c) - p.getX(a), p.getY(c) - p.getY(a), p.getZ(c) - p.getZ(a)] as const
    const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    const mean = [a, b, c].reduce(
      (sum, k) => sum + n.getX(k) * (f[0] ?? 0) + n.getY(k) * (f[1] ?? 0) + n.getZ(k) * (f[2] ?? 0),
      0,
    )
    if (mean <= 0) wrong += 1
  }
  return wrong
}

describe('athlete mesh', () => {
  it.each([
    ['full', buildAthlete('full')],
    ['lite', buildAthlete('lite')],
    ['own arms', buildOwnArms()],
  ])('winds the %s body with its normals, so nothing is culled', (_, geometry) => {
    expect(facesOut(geometry)).toBe(0)
  })

  it('has every part and every bone, standing on the turf at a player’s height', () => {
    const geometry = buildAthlete('full')
    const info = geometry.getAttribute('aInfo')
    const bones = new Set<number>()
    const parts = new Set<number>()
    for (let i = 0; i < info.count; i += 1) {
      bones.add(info.getX(i))
      parts.add(info.getY(i))
    }
    expect([...bones].sort((a, b) => a - b)).toEqual(Object.values(BONE))
    expect([...parts].sort((a, b) => a - b)).toEqual(Object.values(PART))
    geometry.computeBoundingBox()
    expect(geometry.boundingBox?.min.y ?? 1).toBeCloseTo(0, 1)
    expect(geometry.boundingBox?.max.y ?? 0).toBeGreaterThan(1.9)
    expect(geometry.boundingBox?.max.y ?? 0).toBeLessThan(2.05)
  })

  it('keeps the chest and back numbers outside the jersey', () => {
    const position = athleteVisual.numberGeometry.getAttribute('position')
    let checked = 0
    for (let i = 0; i < position.count; i += 1) {
      const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)]
      if (Math.abs(z) > 0.25) continue
      let edge = 0
      for (let a = 0; a < Math.PI * 2; a += 0.01) {
        const p = jerseyPoint(y, a)
        if (Math.abs(p[2] - z) < 0.006 && Math.sign(p[0]) === Math.sign(x)) {
          edge = Math.max(edge, Math.abs(p[0]))
        }
      }
      expect(Math.abs(x)).toBeGreaterThan(edge)
      checked += 1
    }
    expect(checked).toBeGreaterThan(40)
  })

  it('leaves the pick target as wide as it was', () => {
    athleteVisual.pickGeometry.computeBoundingBox()
    const box = athleteVisual.pickGeometry.boundingBox
    expect(athleteVisual.pickScale).toBe(1.5)
    expect((box?.max.z ?? 0) - (box?.min.z ?? 0)).toBeCloseTo(1.24, 5)
    expect(box?.max.y).toBeCloseTo(2.02, 5)
  })
})

describe('gait', () => {
  const play = samplePlay()
  const gait = buildGait(play)
  const blank = (): GaitSample => ({ phase: 0, speed: 0, vx: 0, vy: 0, turn: 0, moved: 0 })

  it('depends on play time alone, so a scrub lands on the same stride', () => {
    const i = play.ids.indexOf('z')
    const direct = { ...sampleGait(gait, i, 1.37, blank()) }
    for (const t of [3, 0.2, 2.9, 0]) sampleGait(gait, i, t, blank())
    expect(sampleGait(gait, i, 1.37, blank())).toEqual(direct)
  })

  it('does not disturb the play’s own facing state', () => {
    const fresh = samplePlay()
    const facing = fresh.facingState.slice()
    const cursors = fresh.segmentCursor.slice()
    buildGait(fresh)
    expect(fresh.facingState).toEqual(facing)
    expect(fresh.segmentCursor).toEqual(cursors)
  })

  it('only strides as far as the player runs', () => {
    for (let i = 0; i < play.count; i += 1) {
      let before = sampleGait(gait, i, 0, blank())
      for (let t = 0.1; t <= play.meta.duration; t += 0.1) {
        const now = { ...sampleGait(gait, i, t, blank()) }
        expect(now.phase).toBeGreaterThanOrEqual(before.phase)
        expect(now.phase - before.phase).toBeLessThan(2.6)
        if (now.moved === before.moved) expect(now.phase).toBe(before.phase)
        before = now
      }
    }
  })
})

/** The sole's height with the hips where the pose put them, from the shader's own steps. */
function sole(pose: Float32Array, leg: number): number {
  const [thigh = 0, spread = 0, knee = 0] = [pose[leg], pose[leg + 1], pose[leg + 2]]
  const down =
    Math.cos(thigh) * (JOINT.hipY - JOINT.kneeY) +
    Math.cos(thigh - knee) * (JOINT.kneeY - JOINT.ankleY)
  return JOINT.hipY + (pose[2] ?? 0) - down * Math.cos(spread) - JOINT.ankleY
}

describe('poses', () => {
  const positions: Position[] = ['QB', 'RB', 'WR', 'C', 'LT', 'DE', 'LB', 'CB', 'S']

  it('keeps a foot on the turf, never through it, at every speed and direction', () => {
    const pose = new Float32Array(POSE_SIZE)
    for (const position of positions) {
      for (const speed of [0, 1, 3, 6, 9]) {
        for (let way = 0; way < 6.2; way += 0.7) {
          for (let phase = 0; phase < 6.3; phase += 0.3) {
            const input = createPoseInput()
            input.position = position
            input.gait = {
              phase,
              speed,
              vx: Math.cos(way) * speed,
              vy: Math.sin(way) * speed,
              turn: 1,
              moved: 2,
            }
            writePose(input, pose, 0)
            const low = Math.min(sole(pose, 4), sole(pose, 8))
            expect(low).toBeGreaterThan(-0.001)
            expect(low).toBeLessThan(0.06)
            for (const angle of pose) expect(Number.isFinite(angle)).toBe(true)
          }
        }
      }
    }
  })

  it('stands a player down in his stance and up into a run', () => {
    const stance = new Float32Array(POSE_SIZE)
    const running = new Float32Array(POSE_SIZE)
    const input = createPoseInput()
    input.position = 'LB'
    writePose(input, stance, 0)
    input.gait = { phase: 0, speed: 8, vx: 8, vy: 0, turn: 0, moved: 5 }
    writePose(input, running, 0)
    expect(running[2] ?? 0).toBeGreaterThan(stance[2] ?? 0)
  })

  it('keeps every chest up enough to read its number, except the center over the ball', () => {
    const pose = new Float32Array(POSE_SIZE)
    for (const position of positions.filter((p) => p !== 'C')) {
      const input = createPoseInput()
      input.position = position
      writePose(input, pose, 0)
      expect(pose[0] ?? 1).toBeLessThan(0.6)
    }
    const input = createPoseInput()
    input.position = 'C'
    input.snapped = 1
    writePose(input, pose, 0)
    expect(pose[0] ?? 1).toBeLessThan(0.6)
  })

  it('puts a ball carrier’s hands on the ball', () => {
    const pose = new Float32Array(POSE_SIZE)
    const input = createPoseInput()
    input.carry = 1
    writePose(input, pose, 0)
    for (const side of ['left', 'right'] as const) {
      const [ahead, up, right] = palm(pose, 0, side)
      // The play data holds the ball 0.35 yd ahead and 1.1 yd up; it is a quarter yard across.
      expect(Math.hypot(ahead - 0.35, up - 1.1, right)).toBeLessThan(0.28)
    }
  })

  it('blocks only up front, only up close, and only after the snap', () => {
    expect(engagement('LT', 0.9, 1)).toBe(1)
    expect(engagement('LT', 3, 1)).toBe(0)
    expect(engagement('LT', 0.9, 0)).toBe(0)
    expect(engagement('WR', 0.9, 1)).toBe(0)
  })

  it('cocks the arm before the throw and reaches before the catch', () => {
    const play = samplePlay()
    const qb = play.ids.indexOf('qb')
    const input = createPoseInput()
    let throwAt = -1
    for (let k = 0; k < play.ball.count; k += 1) {
      if (play.ball.kind[k] === 1 && play.ball.from[k] === qb) throwAt = play.ball.t0[k] ?? -1
    }
    expect(throwAt).toBeGreaterThan(0)
    ballHands(play, qb, throwAt - 1, input)
    expect(input.throwing).toBe(-1)
    expect(input.carry).toBe(1)
    ballHands(play, qb, throwAt - 0.1, input)
    expect(input.throwing).toBeGreaterThan(0.5)
    ballHands(play, qb, throwAt + 0.1, input)
    expect(input.throwing).toBeGreaterThan(1)
  })

  it('shows the POV player his gloves without reaching the middle of the picture', () => {
    const pose = new Float32Array(POSE_SIZE)
    let highest = -Infinity
    for (let phase = 0; phase < 6.3; phase += 0.1) {
      const input = createPoseInput()
      input.position = 'WR'
      input.gait = { phase, speed: 8, vx: 8, vy: 0, turn: 0, moved: 5 }
      writeOwnArms(input, pose)
      for (const side of ['left', 'right'] as const) {
        const [ahead, up] = palm(pose, 0, side)
        if (ahead < 0.2) continue
        // Eye: 1.75 yd up, 0.15 yd ahead. As a share of the half-height at 75 degrees.
        highest = Math.max(highest, (up - 1.75) / (ahead - 0.15) / Math.tan((75 * Math.PI) / 360))
      }
    }
    expect(highest).toBeGreaterThan(-1)
    expect(highest).toBeLessThan(-0.4)
  })
})
