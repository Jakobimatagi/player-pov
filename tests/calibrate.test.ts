import { describe, expect, it } from 'vitest'
import { fieldConfig } from '../src/field/fieldConfig'
import {
  CalibrationError,
  calibrate,
  invert,
  multiply,
  project,
  projectW,
  residuals,
  symmetricEigen,
  type Correspondence,
  type Mat3,
  type Point,
} from '../src/vision/calibrate'
import {
  fieldGridSegments,
  fieldToImage,
  guidedLandmarks,
  landmarkLabel,
  landmarkPoint,
  landmarkX,
  projectGrid,
} from '../src/vision/fieldGrid'
import {
  addPoint,
  describeFieldPoint,
  initialCalibration,
  placePoint,
  removePoint,
  resetTaps,
  selectPoint,
  setLines,
  solve,
  type Calibration,
} from '../src/vision/calibrationModel'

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

/**
 * Field → image homography of a pinhole camera looking at the field plane (z = 0), the way a
 * press-box Wide angle sees it. Image y points down.
 */
function cameraHomography(
  eye: Vec3,
  target: Vec3,
  focal = 1500,
  frame = { width: 1920, height: 1080 },
): Mat3 {
  const forward = unit(sub(target, eye))
  const right = unit(cross(forward, [0, 0, 1]))
  const down = cross(forward, right)
  const R: [Vec3, Vec3, Vec3] = [right, down, forward]
  // Columns r1, r2 (field x, y) and t = −R·eye, then K on the left.
  const t: Vec3 = [-dot(right, eye), -dot(down, eye), -dot(forward, eye)]
  const P: Mat3 = [R[0][0], R[0][1], t[0], R[1][0], R[1][1], t[1], R[2][0], R[2][1], t[2]]
  const K: Mat3 = [focal, 0, frame.width / 2, 0, focal, frame.height / 2, 0, 0, 1]
  return multiply(K, P)
}

const WIDE = cameraHomography([60, -45, 18], [60, 26, 0])
const FRAME = { width: 1920, height: 1080 }
const nfhs = fieldConfig('NFHS')

function pairsFor(fieldToImg: Mat3, field: readonly Point[], noise = () => 0): Correspondence[] {
  return field.map((f) => {
    const p = projectW(fieldToImg, f)
    return { image: { x: p.x + noise(), y: p.y + noise() }, field: f }
  })
}

/** Every whole-yard field point that the camera sees inside the frame. */
function visibleGrid(fieldToImg: Mat3): Point[] {
  const out: Point[] = []
  for (let x = 0; x <= 120; x += 1) {
    for (let y = 0; y <= 53; y += 1) {
      const p = projectW(fieldToImg, { x, y })
      if (p.w > 0 && p.x >= 0 && p.x <= FRAME.width && p.y >= 0 && p.y <= FRAME.height) {
        out.push({ x, y })
      }
    }
  }
  return out
}

function maxRoundTripError(H: Mat3, fieldToImg: Mat3, points: readonly Point[]): number {
  let worst = 0
  for (const f of points) {
    const q = project(H, projectW(fieldToImg, f))
    worst = Math.max(worst, Math.hypot(q.x - f.x, q.y - f.y))
  }
  return worst
}

/** Small seeded PRNG so noisy tests are repeatable. */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

describe('calibrate (DLT)', () => {
  it('recovers a press-box camera from the four guided taps within 0.1 yd', () => {
    const marks = guidedLandmarks({ yardLine: 30, half: 'left' }, { yardLine: 40, half: 'right' })
    const pairs = pairsFor(
      WIDE,
      marks.map((m) => landmarkPoint(m, nfhs)),
    )
    const H = calibrate(pairs)
    const grid = visibleGrid(WIDE)
    expect(grid.length).toBeGreaterThan(1000)
    expect(maxRoundTripError(H, WIDE, grid)).toBeLessThan(0.1)
    expect(Math.max(...residuals(H, pairs))).toBeLessThan(1e-6)
  })

  it('round-trips random known homographies within 0.1 yd', () => {
    const rand = rng(7)
    for (let trial = 0; trial < 50; trial++) {
      const eye: Vec3 = [20 + rand() * 80, -20 - rand() * 50, 6 + rand() * 25]
      const target: Vec3 = [30 + rand() * 60, 10 + rand() * 33, 0]
      const truth = cameraHomography(eye, target, 900 + rand() * 1500)
      const field: Point[] = []
      for (const x of [target[0] - 10, target[0] + 10]) {
        for (const y of nfhs.hashY) field.push({ x, y })
      }
      const H = calibrate(pairsFor(truth, field))
      const grid = visibleGrid(truth)
      if (grid.length === 0) continue
      expect(maxRoundTripError(H, truth, grid)).toBeLessThan(0.1)
    }
  })

  it('fits more than four points and stays close with half-pixel tap noise', () => {
    const rand = rng(42)
    const noise = () => rand() - 0.5 // ±0.5 px
    const field: Point[] = []
    for (const x of [40, 50, 60, 70, 80]) for (const y of nfhs.hashY) field.push({ x, y })
    const H = calibrate(pairsFor(WIDE, field, noise))
    // Between the hashes and the outer tapped lines, where the coach actually charts.
    const inside = visibleGrid(WIDE).filter((p) => p.x >= 40 && p.x <= 80)
    expect(maxRoundTripError(H, WIDE, inside)).toBeLessThan(0.25)
  })

  it('needs four points', () => {
    const pairs = pairsFor(WIDE, [
      { x: 40, y: 17.78 },
      { x: 40, y: 35.56 },
      { x: 50, y: 17.78 },
    ])
    expect(() => calibrate(pairs)).toThrow(CalibrationError)
    try {
      calibrate(pairs)
    } catch (err) {
      expect((err as CalibrationError).code).toBe('too-few-points')
    }
  })

  it('rejects three points on one line and repeated points', () => {
    const collinear = pairsFor(WIDE, [
      { x: 40, y: 17.78 },
      { x: 50, y: 17.78 },
      { x: 60, y: 17.78 },
      { x: 50, y: 35.56 },
    ])
    expect(() => calibrate(collinear)).toThrow(/don’t fix the field/)
    const same = pairsFor(WIDE, [
      { x: 40, y: 17.78 },
      { x: 40, y: 17.78 },
      { x: 40, y: 17.78 },
      { x: 40, y: 17.78 },
    ])
    expect(() => calibrate(same)).toThrow(CalibrationError)
  })

  it('inverts a homography', () => {
    const I = multiply(WIDE, invert(WIDE))
    const s = I[8]
    const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1]
    I.forEach((v, i) => expect(v / s).toBeCloseTo(identity[i]!, 9))
  })

  it('finds eigenpairs of a symmetric matrix', () => {
    const m = [4, 1, 2, 1, 3, 0, 2, 0, 5]
    const { values, vectors } = symmetricEigen(m, 3)
    for (let k = 0; k < 3; k++) {
      const v = [vectors[k]!, vectors[3 + k]!, vectors[6 + k]!]
      for (let r = 0; r < 3; r++) {
        const row = m.slice(r * 3, r * 3 + 3)
        const mv = row.reduce((sum, x, j) => sum + x * v[j]!, 0)
        expect(mv).toBeCloseTo(values[k]! * v[r]!, 9)
      }
    }
  })
})

describe('field landmarks and grid', () => {
  it('reads yard lines the way they are painted', () => {
    expect(landmarkX(30, 'left')).toBe(40)
    expect(landmarkX(30, 'right')).toBe(80)
    expect(landmarkX(50, 'left')).toBe(60)
    expect(landmarkX(50, 'right')).toBe(60)
    expect(landmarkX(0, 'right')).toBe(110)
    expect(landmarkPoint({ yardLine: 20, half: 'left', across: 'far-hash' }, nfhs)).toEqual({
      x: 30,
      y: 35.56,
    })
    expect(landmarkPoint({ yardLine: 20, half: 'left', across: 'near-sideline' }, nfhs).y).toBe(0)
    expect(landmarkLabel({ yardLine: 35, half: 'right', across: 'near-hash' })).toBe(
      'right 35 × near hash',
    )
    expect(landmarkLabel({ yardLine: 50, half: 'left', across: 'far-hash' })).toBe('50 × far hash')
  })

  it('builds sidelines, 21 five-yard lines and hash ticks', () => {
    const segs = fieldGridSegments(nfhs)
    expect(segs.filter((s) => s.kind === 'sideline')).toHaveLength(2)
    expect(segs.filter((s) => s.kind === 'goal-line')).toHaveLength(2)
    expect(segs.filter((s) => s.kind === 'yard-line')).toHaveLength(19)
    expect(segs.filter((s) => s.kind === 'hash')).toHaveLength(80 * 2)
  })

  it('draws the calibrated grid onto the painted lines', () => {
    const marks = guidedLandmarks({ yardLine: 45, half: 'left' }, { yardLine: 45, half: 'right' })
    const field = marks.map((m) => landmarkPoint(m, nfhs))
    const H = calibrate(pairsFor(WIDE, field))
    const toImage = fieldToImage(H, field[0]!)
    const lines = projectGrid(fieldGridSegments(nfhs), toImage, FRAME)
    const fifty = lines.filter((l) => l.kind === 'yard-line' && l.points.length > 0)
    expect(fifty.length).toBeGreaterThan(0)
    // Every drawn vertex matches the true camera's projection of the same field point.
    for (const line of lines) {
      for (const p of line.points) {
        const back = project(H, p)
        const truth = projectW(WIDE, back)
        expect(Math.hypot(truth.x - p.x, truth.y - p.y)).toBeLessThan(0.5)
      }
    }
  })

  it('drops the part of the field behind a low camera', () => {
    // Camera on the sideline at head height, looking almost flat down the field.
    const low = cameraHomography([5, -2, 2], [120, 30, 1.5], 1000)
    const field: Point[] = [
      { x: 20, y: 17.78 },
      { x: 20, y: 35.56 },
      { x: 30, y: 35.56 },
      { x: 30, y: 17.78 },
    ]
    const H = calibrate(pairsFor(low, field))
    const toImage = fieldToImage(H, field[0]!)
    // With the sign fixed, a tapped point is in front and a point behind the eye is not.
    expect(projectW(toImage, field[2]!).w).toBeGreaterThan(0)
    expect(projectW(toImage, { x: 0, y: 0 }).w).toBeLessThan(0)
    const lines = projectGrid(fieldGridSegments(nfhs), toImage, FRAME)
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) {
      for (const p of line.points) {
        expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true)
        expect(Math.abs(p.x)).toBeLessThan(5 * FRAME.width)
        expect(Math.abs(p.y)).toBeLessThan(5 * FRAME.width)
      }
    }
  })
})

describe('calibration model', () => {
  const tapAll = (cal: Calibration) =>
    cal.points.reduce(
      (c, p) => placePoint(c, p.id, projectW(WIDE, landmarkPoint(p.landmark, nfhs))),
      cal,
    )

  it('walks the coach through the four guided taps, then solves', () => {
    let cal = initialCalibration({ yardLine: 30, half: 'left' }, { yardLine: 30, half: 'right' })
    expect(cal.points.map((p) => landmarkLabel(p.landmark))).toEqual([
      'left 30 × near hash',
      'left 30 × far hash',
      'right 30 × far hash',
      'right 30 × near hash',
    ])
    expect(solve(cal, nfhs)).toEqual({ status: 'waiting', placed: 0, needed: 4 })
    cal = placePoint(cal, 'a-near', { x: 1, y: 1 })
    expect(cal.activeId).toBe('a-far')
    cal = tapAll(cal)
    expect(cal.activeId).toBeNull()
    const solved = solve(cal, nfhs)
    expect(solved.status).toBe('ok')
    if (solved.status !== 'ok') return
    expect(solved.maxResidual).toBeLessThan(1e-6)
    expect(Object.keys(solved.residual)).toHaveLength(4)
  })

  it('moving a placed point keeps the active point', () => {
    let cal = tapAll(initialCalibration())
    cal = selectPoint(cal, 'b-far')
    cal = placePoint(cal, 'b-far', { x: 500, y: 300 })
    expect(cal.activeId).toBe('b-far')
  })

  it('relabels the guided points when the yard lines change, keeping the taps', () => {
    const before = tapAll(initialCalibration())
    const after = setLines(before, { yardLine: 20, half: 'left' }, { yardLine: 50, half: 'left' })
    expect(after.points.map((p) => p.image)).toEqual(before.points.map((p) => p.image))
    expect(landmarkPoint(after.points[0]!.landmark, nfhs).x).toBe(30)
    expect(landmarkPoint(after.points[2]!.landmark, nfhs).x).toBe(60)
  })

  it('adds and removes extra points; removing a guided point only clears its tap', () => {
    let cal = initialCalibration()
    cal = addPoint(cal, { yardLine: 45, half: 'left', across: 'near-sideline' })
    cal = addPoint(cal, { yardLine: 45, half: 'right', across: 'near-sideline' })
    expect(cal.points.map((p) => p.id).slice(4)).toEqual(['extra-1', 'extra-2'])
    expect(cal.activeId).toBe('extra-2')
    cal = removePoint(cal, 'extra-1')
    expect(cal.points).toHaveLength(5)
    cal = tapAll(cal)
    cal = removePoint(cal, 'a-near')
    expect(cal.points).toHaveLength(5)
    expect(cal.points[0]!.image).toBeNull()
    expect(cal.activeId).toBe('a-near')
    expect(solve(cal, nfhs).status).toBe('ok')
    expect(resetTaps(cal).points.every((p) => p.image == null)).toBe(true)
  })

  it('reports a bad set of taps instead of throwing', () => {
    let cal = initialCalibration()
    for (const p of cal.points) cal = placePoint(cal, p.id, { x: 10, y: 10 })
    expect(solve(cal, nfhs).status).toBe('error')
  })

  it('describes a field point the way a coach reads film', () => {
    expect(describeFieldPoint({ x: 42, y: 20 })).toBe('left 32.0 · 20.0 yd off near sideline')
    expect(describeFieldPoint({ x: 85, y: 3 })).toBe('right 25.0 · 3.0 yd off near sideline')
    expect(describeFieldPoint({ x: 60.00001, y: 17.78 })).toBe('50 · 17.8 yd off near sideline')
    expect(describeFieldPoint({ x: 5, y: 3 })).toBe('left end zone · 3.0 yd off near sideline')
  })
})
