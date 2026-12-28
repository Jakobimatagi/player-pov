import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { compileChart } from '../src/editor/compileAdapter'
import { fieldConfig } from '../src/field/fieldConfig'
import { hasFeature } from '../src/gfx/quality'
import { COVER_2_LOOK } from '../src/play/cover2Look'
import { MAX_WAYPOINTS } from '../src/play/schema'
import type { LookSource, PlaySource } from '../src/play/sourceTypes'
import { buildBallGeometry } from '../src/scene/ballGeometry'
import { buildOwnArms } from '../src/scene/athleteMesh'
import { athleteVisual } from '../src/scene/athleteVisual'
import { buildFieldMarkings, buildGrass, triangleCount } from '../src/scene/fieldMarkings'
import { buildLining, buildMask } from '../src/scene/helmetMesh'
import { buildRouteRibbon } from '../src/scene/routeRibbon'
import {
  buildCutouts,
  buildGrounds,
  buildSkyDome,
  buildTreeLine,
  STANDS,
  TRACK_IN,
  TRACK_OUT,
} from '../src/scene/surroundingsMesh'
import { FALLBACK_PALETTE } from '../src/theme/palette'

/** The whole scene at the top of the quality ladder, and at the bottom of it. */
const FULL_BUDGET = 70_000
const LITE_BUDGET = 30_000

const lite = athleteVisual.liteGeometry ?? athleteVisual.geometry
const numbers = triangleCount(athleteVisual.numberGeometry)
const around =
  triangleCount(buildGrass()) +
  triangleCount(buildFieldMarkings(fieldConfig())) +
  triangleCount(buildSkyDome(FALLBACK_PALETTE.field)) +
  triangleCount(buildGrounds(FALLBACK_PALETTE.field)) +
  triangleCount(buildTreeLine()) +
  triangleCount(buildCutouts()) +
  triangleCount(buildBallGeometry())
const helmet =
  triangleCount(buildMask(1.6, 0.77)) +
  triangleCount(buildLining(1.6, 0.77)) +
  triangleCount(buildOwnArms())
/** Bodies, their shadows, numbers, the field's surroundings and the POV player's own helmet. */
const fullScene = (players: number) =>
  around +
  helmet +
  (triangleCount(athleteVisual.geometry) + triangleCount(lite) + numbers) * players
const liteScene = (players: number) => around + helmet + (triangleCount(lite) + numbers) * players

describe('scene budget', () => {
  it('stays within 70,000 triangles at full detail and 30,000 on the low tiers', () => {
    expect(triangleCount(athleteVisual.geometry)).toBeLessThanOrEqual(1900)
    expect(triangleCount(lite)).toBeLessThanOrEqual(850)
    expect(fullScene(22)).toBeLessThanOrEqual(FULL_BUDGET)
    expect(liteScene(22)).toBeLessThanOrEqual(LITE_BUDGET)
    // The step down has to be worth taking.
    expect(liteScene(22)).toBeLessThan(fullScene(22) / 2)
  })

  it('keeps shadows and full bodies off the lowest tier', () => {
    expect(hasFeature(0, 'fullPlayers')).toBe(true)
    expect(hasFeature(1, 'fullPlayers')).toBe(true)
    expect(hasFeature(2, 'fullPlayers')).toBe(false)
    expect(hasFeature(2, 'shadows')).toBe(true)
    expect(hasFeature(3, 'shadows')).toBe(false)
  })

  it('maxRoutes keeps 22 players at 12 waypoints within 258 ribbon triangles and 16 draws', () => {
    const count = 22
    const waypoints = 12
    const wpStart = new Uint16Array(count + 1)
    const wpX = new Float32Array(count * waypoints)
    const wpY = new Float32Array(count * waypoints)
    for (let i = 0; i < count; i += 1) {
      wpStart[i] = i * waypoints
      for (let k = 0; k < waypoints; k += 1) {
        wpX[i * waypoints + k] = 30 + k
        wpY[i * waypoints + k] = i
      }
    }
    wpStart[count] = count * waypoints
    const ribbon = triangleCount(buildRouteRibbon({ count, wpStart, wpX, wpY }))
    expect(ribbon).toBeLessThanOrEqual(258)
    expect(ribbon).toBeGreaterThan(0)
    expect(fullScene(count) + ribbon).toBeLessThanOrEqual(FULL_BUDGET)

    const tags = (file: string) =>
      readFileSync(file, 'utf8').match(/<(mesh|instancedMesh)\b/g)?.length ?? 0
    const meshes =
      tags('src/scene/Field.tsx') +
      tags('src/scene/Players.tsx') +
      tags('src/scene/Ball.tsx') +
      tags('src/scene/RouteLines.tsx') +
      tags('src/scene/Surroundings.tsx') +
      // Mask, lining, and the arms of the side being watched.
      3
    expect(meshes).toBeLessThanOrEqual(19)
  })
})

describe('high school surroundings', () => {
  it('keeps bleachers, people and trees off the field and the track', () => {
    expect(STANDS.map((s) => s.side)).toEqual([1, -1])
    const pos = buildCutouts().getAttribute('position')
    for (let i = 0; i < pos.count; i += 1) {
      const people = Math.abs(pos.getX(i)) < 60
      if (people) expect(Math.abs(pos.getZ(i))).toBeGreaterThan(TRACK_OUT)
      else expect(pos.getX(i)).toBeGreaterThan(60 + 10)
    }
    expect(TRACK_IN).toBeGreaterThan(160 / 3 / 2 + 5)
  })

  it('seats the same people on every visit, with room to spare', () => {
    const [a, b] = [buildCutouts(), buildCutouts()].map((g) => g.getAttribute('position').array)
    expect(a).toEqual(b)
    const seated = triangleCount(buildCutouts()) / 2 - 1
    expect(seated).toBeGreaterThan(150)
    expect(seated).toBeLessThan(700)
  })
})

describe('scout look budget', () => {
  it('a play and a look both charted at the waypoint cap compile within the budget', () => {
    const source = JSON.parse(
      readFileSync('fixtures/trips-flood.source.json', 'utf8'),
    ) as PlaySource
    // 11 legs of 1 s each: the snap spot plus 11 waypoints is the 12-waypoint cap.
    const legs = (sign: 1 | -1) =>
      Array.from({ length: MAX_WAYPOINTS - 1 }, (_, k) => ({
        to: { dx: sign * 0.8, dy: k % 2 === 0 ? 1 : -1 },
        dur: 1,
      }))
    const end = MAX_WAYPOINTS - 1
    const play: PlaySource = {
      ...source,
      duration: end,
      players: source.players.map((p) => ({ ...p, legs: legs(1) })),
      ball: { ...source.ball, segments: [{ kind: 'carried', t0: 0, t1: end, carrier: 'qb' }] },
    }
    const look: LookSource = {
      ...COVER_2_LOOK,
      players: COVER_2_LOOK.players.map((p) => ({ ...p, legs: legs(-1) })),
    }
    const chart = compileChart(play, look)
    expect(chart.errors).toEqual([])
    const compiled = chart.compiled
    expect(compiled?.count).toBe(22)
    if (compiled == null) return
    for (let i = 0; i < compiled.count; i += 1) {
      expect((compiled.wpStart[i + 1] ?? 0) - (compiled.wpStart[i] ?? 0)).toBe(MAX_WAYPOINTS)
    }
    const ribbon = triangleCount(buildRouteRibbon(compiled))
    expect(ribbon).toBeLessThanOrEqual(258)
    expect(fullScene(compiled.count) + ribbon).toBeLessThanOrEqual(FULL_BUDGET)

    // One more leg is over the cap: it is reported, never drawn.
    const over: LookSource = {
      ...look,
      players: look.players.map((p, i) =>
        i === 0 ? { ...p, legs: [...p.legs, { to: { dx: 1, dy: 0 }, dur: 1 }] } : p,
      ),
    }
    expect(compileChart({ ...play, duration: MAX_WAYPOINTS }, over).compiled).toBeNull()
  })
})
