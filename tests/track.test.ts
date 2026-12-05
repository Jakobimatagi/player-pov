import { describe, expect, it } from 'vitest'
import { findLibraryFormation } from '../src/formations/library'
import { COVER_2_LOOK } from '../src/play/cover2Look'
import { calibrate, invert, projectW, type Mat3, type Point } from '../src/vision/calibrate'
import { moveSeed, seedPlayers } from '../src/vision/seed'
import {
  footPoint,
  hungarian,
  LINEMEN_ON_TEMPLATE,
  lostStretches,
  projectDetections,
  track,
  type Detection,
  type FrameDetections,
  type SeedPlayer,
} from '../src/vision/track'
import { decodeTracks, encodeTracks, MAX_TRACKS_BYTES, storedBytes } from '../src/vision/trackStore'

// A sideline camera on a 1280×720 frame looking at the field between the 30s (x 30–70):
// near sideline wide along the bottom, far sideline narrower near the top.
const H: Mat3 = calibrate([
  { image: { x: 100, y: 700 }, field: { x: 30, y: 0 } },
  { image: { x: 1180, y: 700 }, field: { x: 70, y: 0 } },
  { image: { x: 1000, y: 150 }, field: { x: 70, y: 53.333 } },
  { image: { x: 280, y: 150 }, field: { x: 30, y: 53.333 } },
])
const G = invert(H) // field → image

const FPS = 30

/** Deterministic PRNG (mulberry32) so noisy tests are repeatable. */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function gauss(r: () => number): number {
  const u = Math.max(1e-12, r())
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r())
}

/** A detection of a player standing at `at` (yards), with pixel noise on the foot. */
function detect(at: Point, r: () => number, noisePx = 1.5, score = 0.9): Detection {
  const foot = projectW(G, at)
  // Rough player height in pixels: 2 yards up the image's local scale.
  const head = projectW(G, { x: at.x, y: at.y + 1 })
  const height = Math.max(20, Math.abs(foot.y - head.y) * 2.5)
  const fx = foot.x + noisePx * gauss(r)
  const fy = foot.y + noisePx * gauss(r)
  return { box: { x: fx - height / 4, y: fy - height, w: height / 2, h: height }, score }
}

type Path = (t: number) => Point

/** Straight line at constant velocity. */
const line =
  (from: Point, vx: number, vy: number, start = 0): Path =>
  (t) => {
    const s = Math.max(0, t - start)
    return { x: from.x + vx * s, y: from.y + vy * s }
  }

interface Sim {
  paths: Map<string, Path>
  /** Hide a player's detection in this frame. */
  hidden?: (id: string, t: number) => boolean
  extra?: (t: number, r: () => number) => Detection[]
  seconds: number
  seed?: number
  noisePx?: number
}

function simulate(sim: Sim): FrameDetections[] {
  const r = rng(sim.seed ?? 1)
  const frames: FrameDetections[] = []
  for (let i = 0; i <= sim.seconds * FPS; i++) {
    const t = i / FPS
    const dets: Detection[] = []
    for (const [id, path] of sim.paths) {
      if (sim.hidden?.(id, t)) continue
      dets.push(detect(path(t), r, sim.noisePx))
    }
    dets.push(...(sim.extra?.(t, r) ?? []))
    // The detector knows nothing about identity: shuffle every frame.
    for (let k = dets.length - 1; k > 0; k--) {
      const j = Math.floor(r() * (k + 1))
      ;[dets[k], dets[j]] = [dets[j]!, dets[k]!]
    }
    frames.push({ t, detections: dets })
  }
  return frames
}

function seedsFrom(
  paths: Map<string, Path>,
  position: SeedPlayer['position'] = 'WR',
): SeedPlayer[] {
  return [...paths].map(([id, path]) => ({ id, team: 'offense', position, at: path(0) }))
}

function errorAt(result: ReturnType<typeof track>, id: string, path: Path, index: number): number {
  const p = result.players.find((pl) => pl.id === id)!.points[index]!
  const truth = path(p.t)
  return Math.hypot(p.x - truth.x, p.y - truth.y)
}

describe('hungarian', () => {
  it('finds the minimum-cost assignment', () => {
    const cost = [
      [4, 1, 3],
      [2, 0, 5],
      [3, 2, 2],
    ]
    expect(hungarian(cost)).toEqual([1, 0, 2])
  })

  it('handles more columns than rows', () => {
    expect(
      hungarian([
        [9, 9, 1, 9],
        [9, 2, 9, 0.5],
      ]),
    ).toEqual([2, 3])
  })

  it('beats greedy nearest-neighbour', () => {
    // Greedy takes row 0 → col 0 (1) and leaves row 1 with 100; optimal is 2 + 3.
    expect(
      hungarian([
        [1, 2],
        [3, 100],
      ]),
    ).toEqual([1, 0])
  })
})

describe('projectDetections', () => {
  it('maps the foot point (bottom-centre of the box) back to yards', () => {
    const at = { x: 45, y: 20 }
    const d = detect(at, rng(1), 0)
    expect(footPoint(d).y).toBeCloseTo(d.box.y + d.box.h)
    const [f] = projectDetections(H, [d])
    expect(f!.at.x).toBeCloseTo(at.x, 6)
    expect(f!.at.y).toBeCloseTo(at.y, 6)
  })

  it('uses an explicit foot point when given', () => {
    const at = { x: 50, y: 30 }
    const foot = projectW(G, at)
    const [f] = projectDetections(H, [{ box: { x: 0, y: 0, w: 10, h: 30 }, score: 1, foot }])
    expect(f!.at.x).toBeCloseTo(50, 6)
    expect(f!.at.y).toBeCloseTo(30, 6)
  })

  it('drops low scores and points off the field', () => {
    const r = rng(2)
    const off = projectW(G, { x: 50, y: 70 })
    const out = projectDetections(H, [
      detect({ x: 40, y: 10 }, r, 0, 0.1),
      { box: { x: off.x - 5, y: off.y - 30, w: 10, h: 30 }, score: 0.9 },
      detect({ x: 40, y: 10 }, r, 0, 0.9),
    ])
    expect(out).toHaveLength(1)
  })

  it('gives a player far from the camera a wider covariance across the field', () => {
    const r = rng(3)
    const [near, far] = projectDetections(H, [
      detect({ x: 50, y: 5 }, r, 0),
      detect({ x: 50, y: 48 }, r, 0),
    ])
    expect(far!.cov[2]).toBeGreaterThan(near!.cov[2])
  })
})

describe('detector output (#101) passes straight in', () => {
  it('accepts frames shaped like FrameDetections from detection.ts', () => {
    const paths = new Map<string, Path>([['h', line({ x: 52, y: 20 }, 1, 6)]])
    // What the detector emits: frame index and size on each frame, a foot on every detection.
    const fromDetector: {
      frameIndex: number
      t: number
      width: number
      height: number
      detections: {
        box: { x: number; y: number; w: number; h: number }
        score: number
        foot: { x: number; y: number }
      }[]
    }[] = simulate({ paths, seconds: 1 }).map((f, frameIndex) => ({
      frameIndex,
      t: f.t,
      width: 1920,
      height: 1080,
      detections: f.detections.map((d) => ({ ...d, foot: footPoint(d) })),
    }))
    const result = track(H, seedsFrom(paths), fromDetector)
    for (let i = 0; i < fromDetector.length; i++) {
      expect(errorAt(result, 'h', paths.get('h')!, i)).toBeLessThan(1)
    }
  })
})

describe('track: synthetic crossing routes', () => {
  it('keeps identities when two receivers cross (mesh)', () => {
    // Two shallow crossers 6 yards apart across, meeting at 1.5 s, 1 yard apart in depth.
    const paths = new Map<string, Path>([
      ['h', line({ x: 52, y: 20 }, 1, 6)],
      ['y', line({ x: 53, y: 38 }, 1, -6)],
    ])
    const frames = simulate({ paths, seconds: 3 })
    const result = track(H, seedsFrom(paths), frames)
    const last = frames.length - 1
    for (const id of ['h', 'y']) {
      for (let i = 0; i <= last; i++) expect(errorAt(result, id, paths.get(id)!, i)).toBeLessThan(1)
    }
    expect(result.players.every((p) => p.lost.length === 0)).toBe(true)
  })

  it('keeps identities through a crossing where both are hidden for 0.3 s', () => {
    const paths = new Map<string, Path>([
      ['x', line({ x: 45, y: 10 }, 2, 7)],
      ['z', line({ x: 45, y: 31 }, 2, -7)],
    ])
    const frames = simulate({ paths, seconds: 3, hidden: (_id, t) => t > 1.35 && t < 1.65 })
    const result = track(H, seedsFrom(paths), frames)
    const last = frames.length - 1
    expect(errorAt(result, 'x', paths.get('x')!, last)).toBeLessThan(1)
    expect(errorAt(result, 'z', paths.get('z')!, last)).toBeLessThan(1)
    const mid = result.players[0]!.points.find((p) => p.t > 1.5)!
    expect(mid.state).toBe('predicted')
    expect(mid.conf).toBeLessThan(0.5)
  })

  it('keeps identities when the crossers merge into one box', () => {
    const paths = new Map<string, Path>([
      ['h', line({ x: 50, y: 15 }, 0, 6)],
      ['z', line({ x: 50.5, y: 33 }, 0, -6)],
    ])
    const merged = (t: number) => t > 1.3 && t < 1.7
    const frames = simulate({
      paths,
      seconds: 3,
      hidden: (_id, t) => merged(t),
      extra: (t, r) => {
        if (!merged(t)) return []
        const a = paths.get('h')!(t)
        const b = paths.get('z')!(t)
        return [detect({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, r)]
      },
    })
    const result = track(H, seedsFrom(paths), frames)
    const last = frames.length - 1
    expect(errorAt(result, 'h', paths.get('h')!, last)).toBeLessThan(1)
    expect(errorAt(result, 'z', paths.get('z')!, last)).toBeLessThan(1)
  })

  it('tracks all 22 from a seeded formation with crossing routes and clutter', () => {
    const offense = findLibraryFormation('lib:gun-spread')!
    const seeds = seedPlayers(offense, COVER_2_LOOK, { losX: 50, ballY: 26.667, direction: 1 })
    expect(seeds).toHaveLength(22)
    const r = rng(7)
    const paths = new Map<string, Path>()
    for (const s of seeds) {
      if (s.team === 'offense') {
        // Receivers cross the field; everyone else drifts a little.
        const skill = ['WR', 'TE', 'RB'].includes(s.position)
        const vy = skill ? (s.at.y > 26.667 ? -1 : 1) * (4 + 3 * r()) : gauss(r) * 0.5
        const vx = skill ? 2 + 3 * r() : 0.3 * gauss(r)
        paths.set(s.id, line(s.at, vx, vy, 0.2))
      } else {
        const vx = s.position === 'DE' || s.position === 'DT' ? -1 : 1 + 2 * r()
        paths.set(s.id, line(s.at, vx, 0.6 * gauss(r), 0.2))
      }
    }
    const frames = simulate({
      paths,
      seconds: 4,
      seed: 11,
      // A referee standing behind the defense and a low-score ghost every frame.
      extra: (_t, rr) => [detect({ x: 62, y: 26 }, rr), detect({ x: 40, y: 5 }, rr, 1.5, 0.1)],
    })
    const result = track(H, seeds, frames)
    let good = 0
    let total = 0
    for (const s of seeds) {
      for (let i = 0; i < frames.length; i++) {
        total++
        if (errorAt(result, s.id, paths.get(s.id)!, i) < 1) good++
      }
    }
    expect(good / total).toBeGreaterThan(0.99)
  })
})

describe('track: lost stretches and confidence', () => {
  it('coasts, then marks a hidden player lost, then picks him up again', () => {
    const paths = new Map<string, Path>([['rb', line({ x: 48, y: 26 }, 0, 0)]])
    const frames = simulate({ paths, seconds: 4, hidden: (_id, t) => t >= 1 && t < 2.5 })
    const result = track(H, seedsFrom(paths, 'RB'), frames)
    const rb = result.players[0]!
    expect(rb.lost).toHaveLength(1)
    const [stretch] = rb.lost
    expect(stretch!.from).toBeGreaterThan(1.55)
    expect(stretch!.from).toBeLessThan(1.7)
    expect(stretch!.to).toBeLessThan(2.5)
    expect(rb.points.find((p) => p.t > 2)!.conf).toBe(0)
    expect(rb.points.at(-1)!.state).toBe('detected')
  })

  it('is less sure of a detection two players could own', () => {
    // At the snap the seed is only good to about a yard, so two players a yard apart could
    // swap; a player alone could not.
    const paths = new Map<string, Path>([
      ['a', line({ x: 50, y: 20 }, 0, 0)],
      ['b', line({ x: 50, y: 21 }, 0, 0)],
      ['c', line({ x: 50, y: 40 }, 0, 0)],
    ])
    const result = track(H, seedsFrom(paths), simulate({ paths, seconds: 1 }))
    const conf = (id: string) => result.players.find((p) => p.id === id)!.points[0]!.conf
    expect(conf('c')).toBeGreaterThan(conf('a'))
    expect(conf('c')).toBeGreaterThan(0.8)
  })

  it('ignores a detection outside every gate', () => {
    const paths = new Map<string, Path>([['x', line({ x: 50, y: 10 }, 0, 0)]])
    const frames = simulate({
      paths,
      seconds: 1,
      extra: (_t, r) => [detect({ x: 60, y: 40 }, r)],
    })
    const result = track(H, seedsFrom(paths), frames)
    expect(errorAt(result, 'x', paths.get('x')!, frames.length - 1)).toBeLessThan(0.5)
  })

  it('skips frames before the snap', () => {
    const paths = new Map<string, Path>([['x', line({ x: 50, y: 10 }, 0, 0)]])
    const frames = simulate({ paths, seconds: 2 })
    const result = track(H, seedsFrom(paths), frames, { snapT: 1 })
    expect(result.t0).toBe(1)
    expect(result.players[0]!.points[0]!.t).toBeGreaterThanOrEqual(1)
  })

  it('lostStretches groups runs of lost points', () => {
    const pt = (t: number, state: 'lost' | 'detected') => ({ t, x: 0, y: 0, conf: 0, state })
    expect(
      lostStretches([
        pt(0, 'detected'),
        pt(1, 'lost'),
        pt(2, 'lost'),
        pt(3, 'detected'),
        pt(4, 'lost'),
      ]),
    ).toEqual([
      { from: 1, to: 2 },
      { from: 4, to: 4 },
    ])
  })
})

describe('track: linemen on template blocks', () => {
  it('holds template players on their spot and lets them claim the detection there', () => {
    const offense = findLibraryFormation('lib:gun-spread')!
    const seeds = seedPlayers(offense, COVER_2_LOOK, { losX: 50, ballY: 26.667, direction: 1 })
    const center = seeds.find((s) => s.id === 'o:c')!
    const rb = seeds.find((s) => s.id === 'o:rb')!
    const used = [center, rb]
    // The center's box wobbles in the pile; the RB runs right past him.
    const paths = new Map<string, Path>([
      [center.id, (t) => ({ x: center.at.x + 0.4 * Math.sin(6 * t), y: center.at.y })],
      [rb.id, line(rb.at, 3, -1.2)],
    ])
    const frames = simulate({ paths, seconds: 2 })
    const result = track(H, used, frames, { modes: LINEMEN_ON_TEMPLATE })
    const c = result.players.find((p) => p.id === center.id)!
    expect(c.mode).toBe('template')
    expect(c.points.every((p) => p.state === 'template' && p.x === center.at.x)).toBe(true)
    expect(errorAt(result, rb.id, paths.get(rb.id)!, frames.length - 1)).toBeLessThan(1)
  })

  it('follows a template path when one is given', () => {
    const seeds: SeedPlayer[] = [
      { id: 'lt', team: 'offense', position: 'LT', at: { x: 50, y: 30 } },
    ]
    const result = track(
      H,
      seeds,
      [
        { t: 0, detections: [] },
        { t: 1, detections: [] },
      ],
      {
        modes: { LT: 'template' },
        template: (_id, t) => ({ x: 50 - t, y: 30 }),
      },
    )
    expect(result.players[0]!.points.map((p) => p.x)).toEqual([50, 49])
  })
})

describe('seedPlayers', () => {
  const offense = findLibraryFormation('lib:gun-spread')!

  it('places the 22 relative to the snap spot, facing the offense direction', () => {
    const seeds = seedPlayers(offense, COVER_2_LOOK, { losX: 40, ballY: 26.667, direction: 1 })
    expect(seeds.filter((s) => s.team === 'offense')).toHaveLength(11)
    expect(seeds.filter((s) => s.team === 'defense')).toHaveLength(11)
    expect(new Set(seeds.map((s) => s.id)).size).toBe(22)
    const qb = seeds.find((s) => s.id === 'o:qb')!
    expect(qb.at.x).toBeCloseTo(35)
    expect(qb.at.y).toBeCloseTo(26.667)
    const x = seeds.find((s) => s.id === 'o:x')!
    expect(x.at.y).toBeCloseTo(26.667 + 18)
    const mike = seeds.find((s) => s.id === 'd:mike')!
    expect(mike.at.x).toBeCloseTo(44)
  })

  it('mirrors when the offense is going toward x = 0', () => {
    const seeds = seedPlayers(offense, COVER_2_LOOK, { losX: 70, ballY: 20, direction: -1 })
    const qb = seeds.find((s) => s.id === 'o:qb')!
    expect(qb.at.x).toBeCloseTo(75)
    const x = seeds.find((s) => s.id === 'o:x')!
    expect(x.at.y).toBeCloseTo(20 - 18)
  })

  it('lines anchored defenders up on their receiver', () => {
    const seeds = seedPlayers(offense, COVER_2_LOOK, { losX: 40, ballY: 26.667, direction: 1 })
    // Gun Spread is 2x2, so the strength is the offense's right: the Z.
    const z = seeds.find((s) => s.id === 'o:z')!
    const corner = seeds.find((s) => s.id === 'd:cb_strong')!
    expect(corner.at.y).toBeCloseTo(z.at.y)
    expect(corner.at.x).toBeCloseTo(z.at.x + 1)
  })

  it('rejects looks on the wrong side', () => {
    expect(() =>
      seedPlayers(COVER_2_LOOK, COVER_2_LOOK, { losX: 40, ballY: 26.667, direction: 1 }),
    ).toThrow()
  })

  it('moveSeed moves one dot', () => {
    const seeds = seedPlayers(offense, COVER_2_LOOK, { losX: 40, ballY: 26.667, direction: 1 })
    const moved = moveSeed(seeds, 'o:qb', { x: 33, y: 25 })
    expect(moved.find((s) => s.id === 'o:qb')!.at).toEqual({ x: 33, y: 25 })
    expect(seeds.find((s) => s.id === 'o:qb')!.at.x).toBeCloseTo(35)
  })
})

describe('trackStore', () => {
  function bigResult(seconds: number) {
    const offense = findLibraryFormation('lib:gun-spread')!
    const seeds = seedPlayers(offense, COVER_2_LOOK, { losX: 50, ballY: 26.667, direction: 1 })
    const paths = new Map<string, Path>(seeds.map((s) => [s.id, line(s.at, 0.5, 0.2)]))
    return track(H, seeds, simulate({ paths, seconds }))
  }

  it('round-trips at 10 Hz to within a tenth of a yard', () => {
    const result = bigResult(3)
    const stored = encodeTracks(result)
    expect(stored.hz).toBe(10)
    expect(storedBytes(stored)).toBeLessThanOrEqual(MAX_TRACKS_BYTES)
    const back = decodeTracks(JSON.parse(JSON.stringify(stored)) as typeof stored)
    const original = result.players[0]!
    const decoded = back.players[0]!
    expect(decoded.points).toHaveLength(31)
    const i = 10 // t = 1 s, frame 30
    expect(decoded.points[i]!.x).toBeCloseTo(original.points[30]!.x, 1)
    expect(decoded.points[i]!.state).toBe(original.points[30]!.state)
    expect(decoded.id).toBe(original.id)
  })

  it('lowers the rate for a long play so it fits in 64 KB', () => {
    const stored = encodeTracks(bigResult(30))
    expect(stored.hz).toBeLessThan(10)
    expect(storedBytes(stored)).toBeLessThanOrEqual(MAX_TRACKS_BYTES)
  })
})
