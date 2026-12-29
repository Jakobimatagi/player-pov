import { describe, expect, it } from 'vitest'
import {
  createHeadMotion,
  HEAD_BOB_LIMIT,
  HEAD_ROLL_LIMIT,
  headMotion,
} from '../src/camera/headMotion'
import { buildLining, buildMask, CLEAR_VIEW, maskBars, maskHeight } from '../src/scene/helmetMesh'

const gait = { phase: 0, speed: 0, vx: 0, vy: 0, turn: 0, moved: 0 }

describe('facemask', () => {
  it('leaves the middle of the picture clear, so it never hides a read', () => {
    for (const bar of maskBars()) {
      for (const p of bar) {
        const inside =
          Math.abs(p.x) - p.r < CLEAR_VIEW.x &&
          p.y - p.r < CLEAR_VIEW.top &&
          p.y + p.r > CLEAR_VIEW.bottom
        expect(inside, `bar at ${p.x.toFixed(2)}, ${p.y.toFixed(2)}`).toBe(false)
      }
    }
  })

  it.each([
    ['desktop', 1.6],
    ['phone upright', 390 / 844],
    ['phone sideways', 844 / 390],
  ])('fits a %s screen with finite, solid bars', (_, aspect) => {
    const half = Math.tan((75 * Math.PI) / 360)
    for (const geometry of [buildMask(aspect, half), buildLining(aspect, half)]) {
      const position = geometry.getAttribute('position')
      expect(position.count).toBeGreaterThan(0)
      for (let i = 0; i < position.count; i += 1) {
        expect(Number.isFinite(position.getX(i) + position.getY(i) + position.getZ(i))).toBe(true)
        // In front of the eye and past the near plane.
        expect(position.getZ(i)).toBeLessThan(-0.05)
      }
    }
  })

  it('squares the opening off on a tall phone', () => {
    expect(maskHeight(1.6)).toBe(1)
    expect(maskHeight(390 / 844)).toBeLessThan(0.75)
  })
})

describe('head motion', () => {
  it('holds still at a standstill, and with reduced motion on', () => {
    const out = createHeadMotion()
    headMotion(gait, false, out)
    expect(Math.abs(out.up) + Math.abs(out.side) + Math.abs(out.roll) + Math.abs(out.pitch)).toBe(0)
    headMotion({ ...gait, speed: 8, phase: 1, turn: 3 }, true, out)
    expect(out).toEqual({ up: 0, side: 0, roll: 0, pitch: 0 })
  })

  it('stays small at any speed, stride or cut', () => {
    const out = createHeadMotion()
    let bobbed = 0
    for (let speed = 0; speed <= 12; speed += 1) {
      for (let phase = 0; phase < 6.3; phase += 0.2) {
        for (const turn of [-12, 0, 12]) {
          headMotion({ ...gait, speed, phase, turn }, false, out)
          expect(Math.abs(out.roll)).toBeLessThanOrEqual(HEAD_ROLL_LIMIT)
          expect(Math.hypot(out.up, out.side)).toBeLessThanOrEqual(HEAD_BOB_LIMIT)
          expect(Math.abs(out.pitch)).toBeLessThanOrEqual(0.03)
          bobbed = Math.max(bobbed, Math.abs(out.up))
        }
      }
    }
    expect(bobbed).toBeGreaterThan(0.02)
  })

  it('leans into a cut', () => {
    const out = createHeadMotion()
    headMotion({ ...gait, speed: 6, phase: 0, turn: 2 }, false, out)
    const left = out.roll
    headMotion({ ...gait, speed: 6, phase: 0, turn: -2 }, false, out)
    expect(left).toBeGreaterThan(out.roll)
    expect(left).toBeGreaterThan(0)
  })
})
