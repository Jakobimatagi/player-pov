import { describe, expect, it } from 'vitest'
import { buildSnap, resolveThrow, type Snap, type SnapSpec } from '../src/daily/engine'
import { CENTER, COVERAGES, type Coverage, type Protection } from '../src/daily/field'
import { CONCEPTS, conceptById, type Slot } from '../src/daily/plays'
import {
  COVERAGE_RULES,
  LANDMARKS,
  READ_RULES,
  readFor,
  SPOTS,
  type Spot,
} from '../src/daily/rules'
import { rightThrows, scoreSnap } from '../src/daily/score'

const spec = (over: Partial<SnapSpec>): SnapSpec => ({
  conceptId: 'smash',
  mirror: false,
  coverage: 'cover3',
  disguise: false,
  blitz: false,
  blitzStrong: true,
  tell: true,
  press: false,
  down: 2,
  distance: 7,
  ...over,
})

const DASHES = /[–—]/
const GENDERED = /\b(he|him|his|she|her)\b/i
const TIMES = Array.from({ length: 22 }, (_, i) => 0.6 + i * 0.1)

/** Does a throw to this slot complete at some moment of the play? */
function completes(snap: Snap, slot: Slot, before = 2.8): boolean {
  const target = snap.offense.findIndex((r) => r.slot === slot)
  if (!snap.eligible.includes(target)) return false
  return TIMES.filter((t) => t < before).some((t) =>
    (['bullet', 'touch'] as const).some(
      (type) => resolveThrow(snap, target, type, t).result === 'complete',
    ),
  )
}

function idOf(snap: Snap, spot: Spot): string {
  if (spot === 'cbStrong') return snap.strong === 1 ? 'cb_r' : 'cb_l'
  if (spot === 'cbWeak') return snap.strong === 1 ? 'cb_l' : 'cb_r'
  return spot
}

describe('2D Daily Read coverage rules', () => {
  it('gives every coverage a job for every defender, with real landmarks', () => {
    for (const coverage of COVERAGES) {
      const rule = COVERAGE_RULES[coverage]
      expect(Object.keys(rule.jobs).sort()).toEqual([...SPOTS].sort())
      const deepZones = Object.values(rule.jobs).filter(
        (job) => 'zone' in job && LANDMARKS[job.zone].deep,
      ).length
      expect(deepZones, coverage).toBe(rule.deep)
    }
    // The textbook shells.
    expect(COVERAGE_RULES.cover0.deep).toBe(0)
    expect(COVERAGE_RULES.cover1.deep).toBe(1)
    expect(COVERAGE_RULES.cover2.deep).toBe(2)
    expect(COVERAGE_RULES.cover2man.deep).toBe(2)
    expect(COVERAGE_RULES.cover3.deep).toBe(3)
    expect(COVERAGE_RULES.cover4.deep).toBe(4)
    expect(COVERAGE_RULES.tampa2.jobs.mike).toEqual({ zone: 'tampaMiddle' })
    expect(COVERAGE_RULES.cover2.jobs.cbStrong).toEqual({ zone: 'squatFlatStrong' })
    expect(COVERAGE_RULES.cover3.jobs.cbStrong).toEqual({ zone: 'deepThirdStrong' })
    expect(COVERAGE_RULES.cover4.jobs.ss).toEqual({ zone: 'innerQuarterStrong' })
  })

  it('builds the defense straight from the coverage rules', () => {
    for (const coverage of COVERAGES) {
      for (const mirror of [false, true]) {
        for (const conceptId of ['smash', 'stick']) {
          const snap = buildSnap(spec({ coverage, mirror, conceptId }), 'left')
          const rule = COVERAGE_RULES[coverage]
          for (const spot of SPOTS) {
            const job = rule.jobs[spot]
            const def = snap.defense.find((d) => d.id === idOf(snap, spot))
            expect(def, `${coverage} ${spot}`).toBeDefined()
            const role = def!.role
            if ('zone' in job) {
              const mark = LANDMARKS[job.zone]
              expect(role.kind, `${coverage} ${spot}`).toBe('zone')
              if (role.kind !== 'zone') continue
              expect(role.at.x).toBeCloseTo(CENTER + snap.strong * mark.dx)
              expect(role.at.d).toBeCloseTo(mark.d)
              expect(role.deep).toBe(mark.deep)
            } else if (job.man !== 'rest') {
              // Man on #1 or #2 on that side, counted from the sideline in, when there is one.
              const side = job.side === 'strong' ? snap.strong : -snap.strong
              const wide = snap.offense
                .map((r, i) => ({ r, i }))
                .filter(({ r }) => r.slot !== 'RB' && Math.sign(r.start.x - CENTER) === side)
                .sort((a, b) => side * (b.r.start.x - a.r.start.x))
              const target = wide[job.man - 1]
              if (target == null) continue
              expect(role, `${coverage} ${spot}`).toMatchObject({ kind: 'man', target: target.i })
            }
          }
        }
      }
    }
  })

  it('rushes four in the coverages that never blitz, and empties the blitzer zone in a zone blitz', () => {
    for (const coverage of ['cover2man', 'tampa2'] as const) {
      const snap = buildSnap(spec({ coverage, blitz: true }), 'left')
      expect(snap.defense.filter((d) => d.role.kind === 'rush')).toHaveLength(4)
    }
    const snap = buildSnap(spec({ coverage: 'cover3', blitz: true, blitzStrong: true }), 'left')
    const sam = snap.defense.find((d) => d.id === 'sam')
    expect(sam?.role.kind).toBe('rush')
    const cover0 = buildSnap(spec({ coverage: 'cover0', conceptId: 'smash' }), 'max')
    expect(cover0.defense.filter((d) => d.role.kind === 'rush').length).toBeGreaterThan(4)
    expect(cover0.defense.some((d) => d.role.kind === 'zone' && d.role.deep)).toBe(false)
  })
})

describe('2D Daily Read read rules', () => {
  it('has a read for every concept against every coverage, using routes the play runs', () => {
    for (const concept of CONCEPTS) {
      const reads = READ_RULES[concept.id]
      expect(reads, concept.id).toBeDefined()
      for (const slot of reads!.hot) expect(concept.routes[slot]).toBeDefined()
      for (const coverage of COVERAGES) {
        const rule = reads!.vs[coverage]
        expect(rule.throw.length, `${concept.id} ${coverage}`).toBeGreaterThan(0)
        expect(new Set(rule.throw).size).toBe(rule.throw.length)
        expect(rule.key.length).toBeGreaterThan(0)
        for (const text of [rule.key, rule.why]) {
          expect(text).not.toMatch(DASHES)
          expect(text).not.toMatch(GENDERED)
        }
      }
    }
  })

  it('agrees with the engine: the right throw is open against a clean pocket', () => {
    const misses: string[] = []
    for (const concept of CONCEPTS) {
      for (const coverage of COVERAGES) {
        for (const mirror of [false, true]) {
          // Four rushers and a slide that picks them all up, with the back free to run.
          const snap = buildSnap(spec({ conceptId: concept.id, coverage, mirror }), 'left')
          if (snap.freeRushers > 0) continue
          const right = rightThrows(snap)
          if (!right.slots.some((slot) => completes(snap, slot))) {
            misses.push(`${concept.id} vs ${coverage}${mirror ? ' mirrored' : ''}`)
          }
        }
      }
    }
    expect(misses).toEqual([])
  })

  it('calls for the hot throw when the protection leaves a rusher free, and it gets out in time', () => {
    const misses: string[] = []
    let checked = 0
    for (const concept of CONCEPTS) {
      for (const coverage of ['cover1', 'cover3', 'cover4', 'cover6'] as const) {
        for (const protection of ['left', 'right'] as Protection[]) {
          const snap = buildSnap(
            spec({ conceptId: concept.id, coverage, blitz: true, blitzStrong: true }),
            protection,
          )
          if (snap.freeRushers === 0) continue
          checked += 1
          const right = rightThrows(snap)
          expect(right.key).toBe('the free rusher')
          expect(right.slots.every((slot) => READ_RULES[concept.id]!.hot.includes(slot))).toBe(true)
          if (!right.slots.some((slot) => completes(snap, slot, snap.pressureT - 0.3))) {
            misses.push(`${concept.id} vs ${coverage} blitz, ${protection}`)
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(5)
    expect(misses).toEqual([])
  })

  it('knows the textbook answers', () => {
    const answer = (conceptId: string, coverage: Coverage) =>
      readFor(conceptId, coverage, false).throw[0]
    const route = (conceptId: string, slot: Slot | undefined) =>
      slot == null ? null : conceptById(conceptId).routes[slot]
    // Smash against Cover 2: high and low on the squatting corner, throw the corner route.
    expect(route('smash', answer('smash', 'cover2'))).toBe('corner')
    // Smash against Cover 3: the corner bails, throw the hitch.
    expect(route('smash', answer('smash', 'cover3'))).toBe('hitch')
    // Flood against Cover 3: the deep out behind the curl to flat defender.
    expect(route('flood', answer('flood', 'cover3'))).toBe('deepOut')
    // Drive against Tampa 2: the middle linebacker runs deep, so the shallow is open.
    expect(route('drive', answer('drive', 'tampa2'))).toBe('shallow')
    // Four verticals against Cover 3: the seams against three deep.
    expect(route('verts', answer('verts', 'cover3'))).toBe('seam')
    // Curl flat against Cover 2: the curl behind the squatting corner.
    expect(route('curl-flat', answer('curl-flat', 'cover2'))).toBe('curl')
    // Mesh against Cover 1: the crossers rub the defenders chasing them.
    expect(['shallow', 'cross']).toContain(route('mesh', answer('mesh', 'cover1')))
    // Dagger against Cover 3: the dig behind the hook defenders.
    expect(route('dagger', answer('dagger', 'cover3'))).toBe('dig')
    // Snag against Cover 3: the flat or the snag off the curl to flat defender.
    expect(['flat', 'snag']).toContain(route('snag', answer('snag', 'cover3')))
    // Levels against Cover 3: high and low on the hook defender, the in first.
    expect(route('levels', answer('levels', 'cover3'))).toBe('in')
    // Y cross against Cover 3: the cross into the open third.
    expect(route('y-cross', answer('y-cross', 'cover3'))).toBe('deepCross')
    // Hitch seam against Cover 3: the corners bail, so the hitch.
    expect(route('hitch-seam', answer('hitch-seam', 'cover3'))).toBe('hitch')
    // Cover 0: the quick throw.
    for (const concept of CONCEPTS) {
      const slot = answer(concept.id, 'cover0')
      expect(['hitch', 'flat', 'slant', 'shallow', 'seam']).toContain(route(concept.id, slot))
    }
  })

  it('grades the read from the rules, not from how the throw came out', () => {
    const snap = buildSnap(spec({ conceptId: 'smash', coverage: 'cover2' }), 'left')
    const corner = snap.offense.findIndex((r) => r.slot === 'H')
    const hitch = snap.offense.findIndex((r) => r.slot === 'X')
    const late = resolveThrow(snap, corner, 'bullet', 2.6)
    const right = scoreSnap(snap, late, null, { target: corner, type: 'bullet' })
    expect(right.read).toBe(true)
    const quick = resolveThrow(snap, hitch, 'bullet', 0.6)
    const wrong = scoreSnap(snap, quick, null, { target: hitch, type: 'bullet' })
    expect(wrong.read).toBe(false)
    expect(wrong.answer).toContain('corner')
    expect(wrong.why.length).toBeGreaterThan(0)
  })
})
