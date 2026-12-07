import { describe, expect, it } from 'vitest'
import { fieldConfig } from '../src/field/fieldConfig'
import { findLibraryFormation, FORMATION_LIBRARY } from '../src/formations/library'
import { findSnap, motionShare, type MotionFrame } from '../src/vision/autoSnap'
import { invert, multiply, project, projectW, type Mat3, type Point } from '../src/vision/calibrate'
import {
  guessFormation,
  offenseSide,
  scoreFormation,
  snapSeedsToPlayers,
  spotOnField,
  type FormationCandidate,
} from '../src/vision/formationGuess'
import {
  proposeCalibration,
  shiftCalibration,
  snapToPaint,
  type Pixels,
} from '../src/vision/lineSnap'
import type { SnapSpot } from '../src/vision/seed'
import type { SeedPlayer } from '../src/vision/track'

type Vec3 = [number, number, number]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const unit = (a: Vec3): Vec3 => {
  const n = Math.hypot(...a)
  return [a[0] / n, a[1] / n, a[2] / n]
}

const W = 960
const HGT = 540
const nfhs = fieldConfig('NFHS')

/** Field → image for a pinhole camera looking at the field plane. */
function camera(eye: Vec3, target: Vec3, f = 900): Mat3 {
  const fw = unit(sub(target, eye))
  const rt = unit(cross(fw, [0, 0, 1]))
  const dn = cross(fw, rt)
  const P: Mat3 = [
    rt[0],
    rt[1],
    -dot(rt, eye),
    dn[0],
    dn[1],
    -dot(dn, eye),
    fw[0],
    fw[1],
    -dot(fw, eye),
  ]
  return multiply([f, 0, W / 2, 0, f, HGT / 2, 0, 0, 1], P)
}

/** A rendered frame of an NFHS field from that camera: green, white yard lines and hash ticks. */
function render(toImage: Mat3): Pixels {
  const H = invert(toImage) // image → field
  const data = new Uint8ClampedArray(W * HGT * 4)
  for (let v = 0; v < HGT; v++) {
    for (let u = 0; u < W; u++) {
      const q = projectW(H, { x: u + 0.5, y: v + 0.5 })
      let c: Vec3 = [70, 80, 90]
      const back = projectW(toImage, q)
      if (back.w > 0 && q.x > -5 && q.x < 125 && q.y > -5 && q.y < 58) {
        c = Math.floor(q.x / 5) % 2 ? [52, 122, 64] : [46, 110, 58]
        // Paint about 4 inches wide, a little wider far away so it stays a pixel or two.
        const lw = 0.13
        const yard = q.x >= 10 && q.x <= 110 && q.y >= 0 && q.y <= 53.333
        if (yard && Math.abs(q.x - Math.round(q.x / 5) * 5) < lw) c = [235, 235, 230]
        const tick =
          q.x > 10 &&
          q.x < 110 &&
          Math.abs(q.x - Math.round(q.x)) < lw &&
          nfhs.hashY.some((h) => Math.abs(q.y - h) < 1 / 3)
        if (tick) c = [235, 235, 230]
      }
      const i = (v * W + u) * 4
      data[i] = c[0]
      data[i + 1] = c[1]
      data[i + 2] = c[2]
      data[i + 3] = 255
    }
  }
  return { width: W, height: HGT, data }
}

const CAM = camera([60, -38, 16], [60, 26, 0])
const FRAME = render(CAM)

describe('snapping taps to the paint', () => {
  it('moves a rough tap onto the yard line × hash crossing', () => {
    for (const field of [
      { x: 50, y: nfhs.hashY[0] },
      { x: 65, y: nfhs.hashY[1] },
      { x: 55, y: nfhs.hashY[0] },
    ]) {
      const truth = projectW(CAM, field)
      const rough = { x: truth.x + 5, y: truth.y - 3 }
      const snapped = snapToPaint(FRAME, rough)
      expect(snapped).not.toBeNull()
      expect(snapped!.onHash).toBe(true)
      expect(Math.hypot(snapped!.point.x - truth.x, snapped!.point.y - truth.y)).toBeLessThan(1.5)
    }
  })

  it('gives up where there is no paint', () => {
    expect(snapToPaint(FRAME, { x: 30, y: 30 })).toBeNull()
  })
})

describe('proposing a calibration from the previous clip', () => {
  it('follows a small pan and zoom with no taps', () => {
    // The previous clip's calibration, then the camera pans a yard and a half and zooms in.
    const previous = invert(CAM)
    const moved = camera([61, -38, 16], [61.5, 26, 0], 960)
    const frame = render(moved)
    const proposal = proposeCalibration(frame, previous, nfhs)
    expect(proposal).not.toBeNull()
    expect(proposal!.used.length).toBeGreaterThanOrEqual(6)
    const truth = invert(moved)
    let worst = 0
    for (let x = 45; x <= 80; x += 5) {
      for (const y of [10, 20, 30, 40]) {
        const px = projectW(moved, { x, y })
        if (px.x < 0 || px.y < 0 || px.x > W || px.y > HGT) continue
        const a = project(proposal!.H, px)
        const b = project(truth, px)
        worst = Math.max(worst, Math.hypot(a.x - b.x, a.y - b.y))
      }
    }
    expect(worst).toBeLessThan(0.3)
  })

  it('lands a whole line off after a big pan, and one 5-yard shift fixes it', () => {
    const previous = invert(CAM)
    const moved = camera([64.5, -38, 16], [64.5, 26, 0])
    const proposal = proposeCalibration(render(moved), previous, nfhs)!
    const px = projectW(moved, { x: 60, y: 20 })
    const off = project(proposal.H, px).x - 60
    expect(Math.abs(Math.abs(off) - 5)).toBeLessThan(0.3)
    const fixed = project(shiftCalibration(proposal.H, -Math.round(off / 5) * 5), px)
    expect(Math.hypot(fixed.x - 60, fixed.y - 20)).toBeLessThan(0.3)
  })

  it('returns null when no yard line × hash crossing is predicted in view', () => {
    // A calibration from somewhere else entirely: every predicted crossing is off the frame.
    const elsewhere = multiply([1, 0, 400, 0, 1, 0, 0, 0, 1], invert(CAM))
    expect(proposeCalibration(FRAME, elsewhere, nfhs)).toBeNull()
  })
})

describe('finding the snap', () => {
  /** 22 players standing still, then moving from `snap` on; the camera pans the whole time. */
  function clip(snap: number, panPxPerS = 30): MotionFrame[] {
    const frames: MotionFrame[] = []
    const players = Array.from({ length: 22 }, (_, i) => ({
      x: 150 + (i % 11) * 60,
      y: 250 + Math.floor(i / 11) * 40,
      vx: (i % 2 ? 1 : -1) * (40 + i * 3),
    }))
    for (let k = 0; k <= 40; k++) {
      const t = k / 10
      const pan = panPxPerS * t
      frames.push({
        t,
        detections: players.map((p) => {
          const run = Math.max(0, t - snap)
          const footX = p.x + p.vx * run + pan
          return { box: { x: footX - 10, y: p.y - 40, w: 20, h: 40 }, score: 0.9 }
        }),
      })
    }
    return frames
  }

  it('finds the frame most players start moving, with the camera panning', () => {
    const guess = findSnap(clip(1.2))
    expect(guess).not.toBeNull()
    expect(guess!.t).toBeCloseTo(1.2, 5)
    expect(guess!.confidence).toBeGreaterThan(0.5)
  })

  it('is not fooled by a pan alone', () => {
    const frames = clip(99, 80)
    expect(findSnap(frames)).toBeNull()
    expect(motionShare(frames[0]!, frames[1]!)).toBe(0)
  })

  it('searches only the first seconds', () => {
    expect(findSnap(clip(3.5), { maxSeconds: 2 })).toBeNull()
  })
})

describe('guessing the formation', () => {
  const snap: SnapSpot = { losX: 45, ballY: 26.667, direction: 1 }
  const candidates: FormationCandidate[] = FORMATION_LIBRARY.map((f) => ({
    name: f.name,
    players: f.players,
  }))
  const truth = findLibraryFormation('Gun Trips Right') ?? FORMATION_LIBRARY[1]!

  /** Players found at the snap: the true formation with a little noise, plus a few defenders. */
  function found(formation: FormationCandidate, s: SnapSpot): Point[] {
    const offense = formation.players.map((p, i) => {
      const at = spotOnField(p.align, s)
      return { x: at.x + ((i % 3) - 1) * 0.3, y: at.y + ((i % 2) - 0.5) * 0.4 }
    })
    const defense = [
      { x: s.losX + s.direction * 5, y: s.ballY },
      { x: s.losX + s.direction * 8, y: s.ballY + 10 },
    ]
    return [...offense, ...defense]
  }

  it('picks the formation the players are in, either direction', () => {
    for (const direction of [1, -1] as const) {
      const s = { ...snap, direction }
      const guess = guessFormation(candidates, found(truth, s), s, { breakdownName: truth.name })
      expect(guess.best?.name).toBe(truth.name)
      expect(guess.best!.matched).toBe(11)
      expect(guess.agreesWithBreakdown).toBe(true)
    }
  })

  it('says when the breakdown disagrees with the film', () => {
    const other = candidates.find(
      (c) => c.name !== truth.name && scoreFormation(c, found(truth, snap), snap).meanError > 0.6,
    )!
    const guess = guessFormation(candidates, found(truth, snap), snap, {
      breakdownName: other.name,
    })
    expect(guess.best?.name).toBe(truth.name)
    expect(guess.agreesWithBreakdown).toBe(false)
    expect(guessFormation(candidates, found(truth, snap), snap).agreesWithBreakdown).toBeNull()
  })

  it('keeps only players behind the line for the offense', () => {
    expect(
      offenseSide(
        [
          { x: 44, y: 1 },
          { x: 52, y: 1 },
        ],
        snap,
      ),
    ).toEqual([{ x: 44, y: 1 }])
  })

  it('puts the seed dots on the players found, one each', () => {
    const seeds: SeedPlayer[] = [
      { id: 'a', team: 'offense', position: 'WR', at: { x: 40, y: 10 } },
      { id: 'b', team: 'offense', position: 'WR', at: { x: 40, y: 12 } },
      { id: 'c', team: 'defense', position: 'CB', at: { x: 60, y: 50 } },
    ]
    const players = [
      { x: 41, y: 12.5 },
      { x: 40.5, y: 9.5 },
    ]
    const out = snapSeedsToPlayers(seeds, players)
    expect(out.moved).toBe(2)
    expect(out.seeds[0]!.at).toEqual({ x: 40.5, y: 9.5 })
    expect(out.seeds[1]!.at).toEqual({ x: 41, y: 12.5 })
    // Nobody near the corner: he stays.
    expect(out.seeds[2]!.at).toEqual({ x: 60, y: 50 })
  })
})

describe('taps per play', () => {
  it('records taps on save and gives the median by how the play was charted', async () => {
    const { readTapLog, recordTaps, tapStats } = await import('../src/chart/tapLog')
    const mem = new Map<string, string>()
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
    }
    recordTaps({ clipId: 'a', mode: 'hand', taps: 40 }, storage)
    recordTaps({ clipId: 'b', mode: 'hand', taps: 30 }, storage)
    recordTaps({ clipId: 'b', mode: 'hand', taps: 6 }, storage) // re-saved after a few more edits
    recordTaps({ clipId: 'c', mode: 'hand', taps: 50 }, storage)
    recordTaps({ clipId: 'd', mode: 'tracked', taps: 12 }, storage)
    recordTaps({ clipId: 'e', mode: 'tracked', taps: 0 }, storage) // nothing pressed: not a play
    const stats = tapStats(readTapLog(storage))
    expect(stats.hand).toEqual({ median: 40, plays: 3 })
    expect(stats.tracked).toEqual({ median: 12, plays: 1 })
    expect(tapStats([])).toEqual({
      hand: { median: null, plays: 0 },
      tracked: { median: null, plays: 0 },
    })
  })
})
