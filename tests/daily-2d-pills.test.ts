import { describe, expect, it } from 'vitest'
import type { SnapSpec } from '../src/daily/engine'
import { buildSnap, lineSnap, linemenAt, offenseAt, QB_START } from '../src/daily/engine'
import { FIELD_W } from '../src/daily/field'
import { type Box, FIELD_BOTTOM, MIN_PILL_SHRINK, pillLayout, snapFace } from '../src/daily/pills'
import { CONCEPTS } from '../src/daily/plays'

const base: SnapSpec = {
  conceptId: 'smash',
  mirror: false,
  coverage: 'cover3',
  disguise: false,
  blitz: false,
  blitzStrong: true,
  tell: true,
  press: false,
  down: 1,
  distance: 10,
  toGoal: 60,
  bounded: true,
}

// 1 on a laptop up to 1.5 on a narrow phone, as Field's text scale runs.
const SCALES = [1, 1.1, 1.2, 1.3, 1.4, 1.5]

function apart(a: Box, b: Box): boolean {
  return Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.d - b.d) >= (a.h + b.h) / 2
}

/** Every play both ways, with the back out and in, in the open field, the red zone and backed up. */
function* everySnap() {
  for (const concept of CONCEPTS)
    for (const mirror of [false, true])
      for (const max of [false, true])
        for (const toGoal of [60, 8, 97]) {
          const spec = { ...base, conceptId: concept.id, mirror, toGoal }
          yield {
            name: `${concept.id}${mirror ? ' mirrored' : ''}${max ? ' max' : ''} at ${toGoal} to go`,
            snap: max ? buildSnap(spec, 'max') : lineSnap(spec),
          }
        }
}

describe('route names before the snap', () => {
  it('fit behind the line next to every player, clear of each other, the line and the Snap button', () => {
    for (const { name, snap } of everySnap()) {
      for (const k of SCALES) {
        const pills = pillLayout(snap, k)
        expect(pills, `${name} at ${k}`).not.toBeNull()
        if (pills == null) continue
        const radius = Math.min(k, 1.3)
        const showing = snap.offense.filter((r) => !(r.slot === 'RB' && snap.backIn)).length
        expect(pills.length).toBe(showing)
        const blockers: Box[] = [
          ...linemenAt(0).map((p) => ({ ...p, w: 1.4, h: 1 })),
          ...snap.offense.map((_, i) => ({
            ...offenseAt(snap, i, 0),
            w: 2 * radius,
            h: 2 * radius,
          })),
          { ...QB_START, w: 2 * radius, h: 2 * radius },
          snapFace(QB_START, k),
        ]
        pills.forEach((pill, n) => {
          const where = `${name} at ${k}, ${pill.tag} ${pill.route}`
          // Behind the line, so nothing covers the defense, and on the field.
          expect(pill.d + pill.h / 2, where).toBeLessThan(0)
          expect(pill.d - pill.h / 2, where).toBeGreaterThan(FIELD_BOTTOM)
          expect(pill.x - pill.w / 2, where).toBeGreaterThan(0)
          expect(pill.x + pill.w / 2, where).toBeLessThan(FIELD_W)
          // Next to its player.
          const gap = Math.hypot(pill.near.x - pill.player.x, pill.near.d - pill.player.d)
          expect(gap, where).toBeLessThan(7)
          for (const blocker of blockers) expect(apart(pill, blocker), where).toBe(true)
          pills.slice(n + 1).forEach((other) => expect(apart(pill, other), where).toBe(true))
          // Words shrink a little on a crowded phone, never much.
          expect(pill.size, where).toBeGreaterThanOrEqual(Math.max(1, k * MIN_PILL_SHRINK) - 1e-9)
          expect(pill.size, where).toBeLessThanOrEqual(k)
        })
      }
    }
  }, 60_000)

  it('keep full size on a laptop', () => {
    for (const { name, snap } of everySnap()) {
      for (const pill of pillLayout(snap, 1) ?? []) expect(pill.size, name).toBe(1)
    }
  })

  it('name the read number and the route, with no letter or depth behind the line', () => {
    const pills = pillLayout(lineSnap({ ...base, conceptId: 'mesh' }), 1) ?? []
    const words = pills.map((p) => `${p.tag} ${p.route}`)
    expect(words).toContain('2 Shallow 1')
    expect(words.some((w) => w.startsWith('C '))).toBe(true)
    for (const w of words) expect(w).not.toMatch(/ -?0$| -\d/)
  })
})
