import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { editorReducer, type EditorAction } from '../src/editor/actions'
import { compileChart } from '../src/editor/compileAdapter'
import { nextWeakPoint, weakPoints } from '../src/editor/confidence'
import { EditorCanvas } from '../src/editor/EditorCanvas'
import { createEditorState, MAX_LEGS, type EditorState } from '../src/editor/state'
import { findLibraryFormation } from '../src/formations/library'
import { compileSource } from '../src/play/compileSource'
import { COVER_2_LOOK } from '../src/play/cover2Look'
import type { PlayFile } from '../src/play/types'
import type { Point } from '../src/vision/calibrate'
import { seedPlayers, type SnapSpot } from '../src/vision/seed'
import {
  fitLegTicks,
  MAX_DURATION,
  simplifyTrack,
  TICKS_PER_SECOND,
  tracksToSource,
} from '../src/vision/toSource'
import {
  lostStretches,
  type IdentityTrack,
  type PointState,
  type SeedPlayer,
  type TrackPoint,
  type TrackResult,
} from '../src/vision/track'
import { decodeTracks, encodeTracks } from '../src/vision/trackStore'

const SNAP: SnapSpot = { losX: 45, ballY: 26.667, direction: 1 }
const HZ = 10
const T0 = 3.2 // clip seconds at the snap

type Path = (t: number) => Point
type Grade = (t: number) => { conf: number; state: PointState }

const sure: Grade = () => ({ conf: 0.85, state: 'detected' })

/** A tracking result sampled at 10 Hz from analytic paths (t is seconds after the snap). */
function tracksFrom(
  seeds: readonly SeedPlayer[],
  paths: ReadonlyMap<string, Path>,
  seconds: number,
  grades: ReadonlyMap<string, Grade> = new Map(),
  snap: SnapSpot = SNAP,
): TrackResult {
  const players: IdentityTrack[] = seeds.map((s) => {
    const path = paths.get(s.id) ?? (() => s.at)
    const grade = grades.get(s.id) ?? sure
    const points: TrackPoint[] = []
    for (let i = 0; i <= Math.round(seconds * HZ); i++) {
      const t = i / HZ
      const at = path(t)
      const g = grade(t)
      // Paths are written for an offense moving +x; turn them for the clip's direction.
      const x = snap.losX + snap.direction * (at.x - SNAP.losX)
      const y = snap.ballY + snap.direction * (at.y - SNAP.ballY)
      points.push({ t: T0 + t, x, y, ...g })
    }
    return {
      id: s.id,
      team: s.team,
      position: s.position,
      ...(s.jersey != null ? { jersey: s.jersey } : {}),
      mode: 'track',
      points,
      lost: lostStretches(points),
    }
  })
  return { t0: T0, players }
}

const offense = findLibraryFormation('lib:gun-trips-rt')!
const seeds = seedPlayers(offense, COVER_2_LOOK, SNAP)
const seed = (id: string) => seeds.find((s) => s.id === id)!

/** Straight line from `from` at `v` yd/s per axis. */
const line =
  (from: Point, vx: number, vy: number): Path =>
  (t) => ({ x: from.x + vx * t, y: from.y + vy * t })

/** Polyline through timed corners, held after the last. */
function corners(from: Point, stops: { t: number; x: number; y: number }[]): Path {
  const pts = [{ t: 0, x: from.x, y: from.y }, ...stops]
  return (t) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!
      const b = pts[i + 1]!
      if (t <= b.t) {
        const u = (t - a.t) / (b.t - a.t)
        return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }
      }
    }
    const last = pts[pts.length - 1]!
    return { x: last.x, y: last.y }
  }
}

/** A plausible play: an out by Z, a post by X, the back in the flat, the rest drifting. */
function playPaths(): Map<string, Path> {
  const z = seed('o:z').at
  const x = seed('o:x').at
  const rb = seed('o:rb').at
  return new Map<string, Path>([
    [
      'o:z',
      corners(z, [
        { t: 1.5, x: z.x + 10, y: z.y },
        { t: 2.5, x: z.x + 10, y: z.y - 6 },
      ]),
    ],
    [
      'o:x',
      corners(x, [
        { t: 1.4, x: x.x + 10, y: x.y },
        { t: 3.0, x: x.x + 22, y: x.y - 8 },
      ]),
    ],
    ['o:rb', line(rb, 0.5, -4)],
    ['d:cb_strong', line(seed('d:cb_strong').at, -0.5, 0)],
    ['d:cb_weak', line(seed('d:cb_weak').at, 2, 0)],
    ['d:fs', line(seed('d:fs').at, 1, 2)],
    ['d:mike', line(seed('d:mike').at, 1.5, -1)],
  ])
}

function pythonErrors(play: PlayFile): string[] {
  const file = join(tmpdir(), `to-source-${process.pid}.json`)
  writeFileSync(file, JSON.stringify(play))
  const result = spawnSync('python3', ['schema/validate.py', file, 'schema/play.schema.json'], {
    encoding: 'utf8',
  })
  if (result.error != null || /ModuleNotFoundError/.test(result.stderr)) return ['python']
  return result.stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('OK') && !l.startsWith('WARN'))
}

const hasJsonschema =
  spawnSync('python3', ['-c', 'import jsonschema'], { encoding: 'utf8' }).status === 0

function compiledAt(play: PlayFile, id: string, t: number): Point {
  const wps = play.players.find((p) => p.id === id)!.waypoints
  for (let i = 0; i < wps.length - 1; i++) {
    const a = wps[i]!
    const b = wps[i + 1]!
    if (t <= b.t) {
      const u = (t - a.t) / (b.t - a.t)
      return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }
    }
  }
  const last = wps[wps.length - 1]!
  return { x: last.x, y: last.y }
}

describe('simplifyTrack', () => {
  const sample = (path: Path, seconds: number) =>
    Array.from({ length: Math.round(seconds * HZ) + 1 }, (_, i) => {
      const at = path(i / HZ)
      return { t: i / HZ, dx: at.x, dy: at.y }
    })

  it('keeps a straight run at constant speed as one leg', () => {
    expect(simplifyTrack(sample(line({ x: 0, y: 0 }, 5, 1), 3), MAX_LEGS, 0.5)).toEqual([0, 30])
  })

  it('finds the cut of an out route', () => {
    const out = corners({ x: 0, y: 0 }, [
      { t: 1.5, x: 10, y: 0 },
      { t: 2.5, x: 10, y: -6 },
    ])
    expect(simplifyTrack(sample(out, 2.5), MAX_LEGS, 0.5)).toEqual([0, 15, 25])
  })

  it('counts a stop as a corner even when the path is straight', () => {
    const stopGo = corners({ x: 0, y: 0 }, [
      { t: 1, x: 0, y: 0 },
      { t: 3, x: 12, y: 0 },
    ])
    expect(simplifyTrack(sample(stopGo, 3), MAX_LEGS, 0.5)).toEqual([0, 10, 30])
  })

  it('never spends more than the leg budget', () => {
    const zigzag: Path = (t) => ({ x: 4 * t, y: 3 * Math.sin(8 * t) })
    const keep = simplifyTrack(sample(zigzag, 6), 4, 0.1)
    expect(keep).toHaveLength(5)
    expect(keep[0]).toBe(0)
    expect(keep.at(-1)).toBe(60)
  })
})

describe('fitLegTicks', () => {
  it('keeps the wanted ends when every leg is legal', () => {
    expect(fitLegTicks([8, 20, 32], [1, 1, 1], 32)).toEqual([8, 20, 32])
  })

  it('borrows time from the neighbours for a leg that is too fast', () => {
    // Leg 2 wants 1 tick but needs 6; the others give it room.
    const ticks = fitLegTicks([10, 11, 32], [2, 6, 2], 32)
    expect(ticks[2]).toBe(32)
    expect(ticks[1]! - ticks[0]!).toBeGreaterThanOrEqual(6)
    expect(ticks[0]).toBeGreaterThanOrEqual(2)
    expect(32 - ticks[1]!).toBeGreaterThanOrEqual(2)
  })
})

describe('tracksToSource', () => {
  const tracks = tracksFrom(seeds, playPaths(), 4)

  it('compiles a tracked clip with compileSource and no errors, for every player', () => {
    const { source, look, warnings } = tracksToSource(tracks, { snap: SNAP, name: 'Trips Out' })
    expect(warnings).toEqual([])
    expect(source.players).toHaveLength(11)
    expect(look.players).toHaveLength(11)
    expect(look.side).toBe('defense')
    const chart = compileChart(source, look)
    expect(chart.errors).toEqual([])
    expect(chart.compiled).not.toBeNull()
    // Every one of the 22 has a track the viewer can ride.
    expect(chart.play!.players).toHaveLength(22)
    expect(new Set(chart.play!.players.map((p) => p.id)).size).toBe(22)
    for (const p of chart.play!.players) expect(p.waypoints.length).toBeGreaterThanOrEqual(2)
  })

  it.skipIf(!hasJsonschema)('passes the Python validator too', () => {
    const { source, look } = tracksToSource(tracks, { snap: SNAP })
    expect(pythonErrors(compileSource(source, look).play)).toEqual([])
  })

  it('aligns each player at his snap point relative to the ball', () => {
    const { source, look } = tracksToSource(tracks, { snap: SNAP })
    const z = source.players.find((p) => p.slot === 'z')!
    expect(z.align.dx).toBeCloseTo(seed('o:z').at.x - SNAP.losX, 2)
    expect(z.align.dy).toBeCloseTo(seed('o:z').at.y - SNAP.ballY, 2)
    const fs = look.players.find((p) => p.slot === 'fs')!
    expect(fs.align).toEqual({
      dx: Math.round((seed('d:fs').at.x - SNAP.losX) * 100) / 100,
      dy: Math.round((seed('d:fs').at.y - SNAP.ballY) * 100) / 100,
    })
    expect(source.ballSpot).toEqual({ yardLine: 35, hash: 'M' })
    expect(source.ball.segments).toEqual([
      { kind: 'carried', t0: 0, t1: source.duration, carrier: 'qb' },
    ])
    expect(source.ball.snap).toBe('shotgun')
  })

  it('times each leg from the track, adding up to the duration exactly', () => {
    const { source, look } = tracksToSource(tracks, { snap: SNAP })
    expect(source.duration).toBe(4)
    for (const p of [...source.players, ...look.players]) {
      if (p.legs.length === 0) continue
      let t = 0
      for (const leg of p.legs) {
        t += leg.dur!
        expect(leg.speed).toBeUndefined()
        expect(Number.isInteger(leg.dur! * TICKS_PER_SECOND)).toBe(true)
      }
      expect(t).toBe(source.duration)
    }
    // Z's out: 10 yards upfield by 1.5 s, 6 yards out by 2.5 s, then he stands.
    const z = source.players.find((p) => p.slot === 'z')!
    expect(z.legs.map((l) => l.dur)).toEqual([1.5, 1, 1.5])
    expect(z.legs[0]!.to).toEqual({ dx: 10, dy: 0 })
    expect(z.legs[1]!.to).toEqual({ dx: 0, dy: -6 })
    // And the compiled play puts him where the clip did, at every sample.
    const play = compileSource(source, look).play
    const path = playPaths().get('o:z')!
    for (let t = 0; t <= 4; t += 0.1) {
      const want = path(t)
      const got = compiledAt(play, 'z', t)
      expect(Math.hypot(got.x - want.x, got.y - want.y)).toBeLessThan(0.6)
    }
  })

  it(`caps every route at MAX_LEGS (${MAX_LEGS}) legs`, () => {
    const h = seed('o:h').at
    const paths = new Map(playPaths())
    paths.set('o:h', (t) => ({ x: h.x + 3 * t, y: h.y + 2.5 * Math.sin(7 * t) }))
    const { source, look } = tracksToSource(tracksFrom(seeds, paths, 6), {
      snap: SNAP,
      tolerance: 0.05,
    })
    const hp = source.players.find((p) => p.slot === 'h')!
    expect(hp.legs).toHaveLength(MAX_LEGS)
    const chart = compileChart(source, look)
    expect(chart.errors).toEqual([])
    expect(chart.play!.players.find((p) => p.id === 'h')!.waypoints).toHaveLength(MAX_LEGS + 1)
    expect(
      tracksToSource(tracksFrom(seeds, paths, 6), { snap: SNAP, maxLegs: 3 }).source.players.find(
        (p) => p.slot === 'h',
      )!.legs,
    ).toHaveLength(3)
  })

  it('slows a leg the tracker made impossibly fast so the play stays legal', () => {
    const y = seed('o:y').at
    const paths = new Map(playPaths())
    // An identity swap: Y jumps 8 yards between two samples.
    paths.set('o:y', (t) => ({ x: y.x + (t < 2 ? 2 * t : 2 * t + 8), y: y.y }))
    const { source, look } = tracksToSource(tracksFrom(seeds, paths, 4), { snap: SNAP })
    const chart = compileChart(source, look)
    expect(chart.errors).toEqual([])
    for (const leg of source.players.find((p) => p.slot === 'y')!.legs) {
      expect(Math.hypot(leg.to.dx, leg.to.dy) / leg.dur!).toBeLessThanOrEqual(11)
    }
  })

  it('cuts a clip longer than the schema allows', () => {
    const { source, warnings } = tracksToSource(tracksFrom(seeds, playPaths(), 17), {
      snap: SNAP,
    })
    expect(source.duration).toBe(MAX_DURATION)
    expect(warnings[0]).toMatch(/first 15 s/)
  })

  it('writes the same play whichever way the offense moved in the clip', () => {
    const away: SnapSpot = { losX: 75, ballY: 20, direction: -1 }
    const a = tracksToSource(tracksFrom(seeds, playPaths(), 4, new Map(), away), { snap: away })
    const b = tracksToSource(tracks, { snap: SNAP })
    // The offense moved toward x = 0 from the 45 (field x 75), so the play's 35 yard line.
    expect(a.source.ballSpot.yardLine).toBe(35)
    expect(a.source.players).toEqual(b.source.players)
    expect(a.look.players).toEqual(b.look.players)
    expect(compileChart(a.source, a.look).errors).toEqual([])
  })

  it('compiles from the stored 10 Hz tracks as well', () => {
    const stored = decodeTracks(encodeTracks(tracks))
    const { source, look } = tracksToSource(stored, { snap: SNAP })
    expect(compileChart(source, look).errors).toEqual([])
  })

  describe('anchored defenders', () => {
    const anchors = { cb_strong: 'strong#1', cb_weak: 'weak#1' } as const
    const result = tracksToSource(tracks, { snap: SNAP, side: 'defense', anchors })
    const { source, look } = result

    it('puts the defense in the source and the offense in the look', () => {
      expect(source.side).toBe('defense')
      expect(look.side).toBe('offense')
      expect(source.players.map((p) => p.slot)).toContain('cb_strong')
      expect(source.ball.segments[0]).toMatchObject({ kind: 'carried', carrier: 'qb' })
    })

    it('writes them relative to their receiver, measuring outside', () => {
      const strong = source.players.find((p) => p.slot === 'cb_strong')!
      const weak = source.players.find((p) => p.slot === 'cb_weak')!
      expect(strong.anchor).toBe('strong#1')
      expect(weak.anchor).toBe('weak#1')
      // Trips right: the strong side is the offense's right (field y below the ball), so
      // outside is -y there and the stored dy flips; the weak side is not mirrored.
      const z = seed('o:z').at
      const cb = seed('d:cb_strong').at
      expect(strong.align.dy).toBeCloseTo(-(cb.y - z.y), 2)
      const x = seed('o:x').at
      const cbw = seed('d:cb_weak').at
      expect(weak.align.dy).toBeCloseTo(cbw.y - x.y, 2)
      // Unanchored defenders stay fixed yards from the ball.
      expect(source.players.find((p) => p.slot === 'fs')!.anchor).toBeUndefined()
    })

    it('compiles back to the tracked spots against this formation', () => {
      const chart = compileChart(source, look)
      expect(chart.errors).toEqual([])
      const play = chart.play!
      for (const id of ['d:cb_strong', 'd:cb_weak', 'd:fs']) {
        const slot = id.slice(2)
        const path = playPaths().get(id) ?? (() => seed(id).at)
        for (const t of [0, 1, 2.5, 4]) {
          const want = path(t)
          const got = compiledAt(play, slot, t)
          expect(Math.hypot(got.x - want.x, got.y - want.y), `${slot} at ${t}`).toBeLessThan(0.6)
        }
      }
    })
  })

  describe('confidence', () => {
    const grades = new Map<string, Grade>([
      // Z is occluded between 1.0 and 1.3 s: detections drop, then he is lost.
      [
        'o:z',
        (t) =>
          t > 0.95 && t < 1.35
            ? { conf: 0, state: 'lost' }
            : { conf: t > 2.6 && t < 2.8 ? 0.3 : 0.9, state: 'detected' },
      ],
      ['o:c', () => ({ conf: 0.5, state: 'template' })],
      // LT stands still on a poor track the whole play: his alignment and his one leg.
      ['o:lt', () => ({ conf: 0.2, state: 'predicted' })],
    ])
    const graded = tracksFrom(seeds, playPaths(), 4, grades)
    const { source, look, confidence } = tracksToSource(graded, { snap: SNAP })

    it('keeps one entry per waypoint, with the lowest confidence of its stretch', () => {
      const z = confidence['ours:z']!
      expect(z).toHaveLength(source.players.find((p) => p.slot === 'z')!.legs.length + 1)
      expect(z[0]).toEqual({ conf: 0.9, lost: false, template: false, t: T0 })
      // The first leg (to the cut at 1.5 s) spans the lost stretch.
      expect(z[1]).toMatchObject({ conf: 0, lost: true, t: T0 + 1.5 })
      expect(z[2]).toMatchObject({ conf: 0.9, lost: false })
      // The last leg covers the low patch at 2.7 s.
      expect(z[3]).toMatchObject({ conf: 0.3, lost: false, t: T0 + 4 })
      expect(confidence['ours:c']![0]).toMatchObject({ template: true })
    })

    it('lists the weak ones in clip order and walks through them', () => {
      const state = createEditorState({ source, look, confidence })
      const weak = weakPoints(state)
      expect(weak.map((w) => `${w.ref.slot}:${w.ref.leg}`)).toEqual(['lt:-1', 'z:0', 'lt:0', 'z:2'])
      expect(weak[1]).toMatchObject({ lost: true, t: T0 + 1.5 })
      expect(nextWeakPoint(weak, null)).toBe(weak[0])
      expect(nextWeakPoint(weak, { ref: weak[0]!.ref })).toBe(weak[1])
      expect(nextWeakPoint(weak, { ref: weak[3]!.ref })).toBe(weak[0])
      // From a waypoint that isn't weak, the next one after the clip time.
      expect(nextWeakPoint(weak, { ref: { side: 'ours', slot: 'x', leg: 0 }, t: T0 + 2 })).toBe(
        weak[2],
      )
      expect(nextWeakPoint([], null)).toBeUndefined()
    })

    it('rings the weak waypoints on the chart, dashed where the player was lost', () => {
      const state = createEditorState({ source, look, confidence })
      const html = renderToStaticMarkup(
        createElement(EditorCanvas, { state, width: 480, height: 640 }),
      )
      expect(html.split('data-weak=').length - 1).toBe(4)
      expect(html).toContain('data-weak="ours:z:0" data-lost="true"')
      expect(html).toContain('Check z waypoint 1: player lost')
      expect(html).toContain('Check lt alignment: confidence 20%')
    })
  })
})

describe('editor reducer with tracker confidence', () => {
  const graded = tracksFrom(
    seeds,
    playPaths(),
    4,
    new Map<string, Grade>([['o:z', (t) => ({ conf: t > 2 ? 0.2 : 0.9, state: 'detected' })]]),
  )
  const play = tracksToSource(graded, { snap: SNAP })
  const fresh = (): EditorState =>
    createEditorState({ source: play.source, look: play.look, confidence: play.confidence })
  const run = (s: EditorState, ...actions: EditorAction[]) => actions.reduce(editorReducer, s)
  const Z = { side: 'ours', slot: 'z' } as const
  const flagged = (s: EditorState) => weakPoints(s).map((w) => `${w.ref.slot}:${w.ref.leg}`)

  it('loads the confidence with the chart', () => {
    expect(fresh().confidence).toBe(play.confidence)
    const loaded = run(createEditorState({ source: play.source, look: play.look }), {
      type: 'load',
      source: play.source,
      look: play.look,
      playId: null,
      baseVersion: null,
      lookId: null,
      lookBaseVersion: null,
      confidence: play.confidence,
    })
    expect(loaded.confidence).toBe(play.confidence)
    expect(flagged(loaded)).toEqual(['z:1', 'z:2'])
  })

  it('stops flagging a waypoint once the coach moves it, and undo brings it back', () => {
    const s = fresh()
    const moved = run(s, { type: 'moveLeg', ref: { ...Z, leg: 1 }, to: { dx: 0, dy: -20 } })
    expect(flagged(moved)).toEqual(['z:2'])
    expect(flagged(run(moved, { type: 'undo' }))).toEqual(['z:1', 'z:2'])
  })

  it('keeps flags on the right waypoints when legs are added or removed', () => {
    const s = fresh()
    const added = run(s, { type: 'addLeg', ref: Z, to: { dx: 2, dy: -20 }, at: 0 })
    expect(flagged(added)).toEqual(['z:2', 'z:3'])
    const removed = run(s, { type: 'removeLeg', ref: { ...Z, leg: 0 } })
    expect(flagged(removed)).toEqual(['z:0', 'z:1'])
    const appended = run(s, { type: 'addLeg', ref: Z, to: { dx: 0, dy: -30 } })
    expect(flagged(appended)).toEqual(['z:1', 'z:2'])
  })

  it('forgets a side lined up from a preset', () => {
    const s = run(fresh(), { type: 'applyFormation', side: 'ours', preset: 'trips-rt' })
    expect(flagged(s)).toEqual([])
  })
})
