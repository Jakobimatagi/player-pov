/**
 * State of one clip's calibration: the landmarks the coach is tapping, where they tapped them,
 * and the homography those taps give (issue #100). Pure, so the chart page (#99) can keep it per
 * clip and the tests can drive it without a DOM.
 */
import type { FieldConfig } from '../field/fieldConfig'
import {
  CalibrationError,
  MIN_POINTS,
  calibrate,
  residuals,
  type Mat3,
  type Point,
} from './calibrate'
import { guidedLandmarks, landmarkPoint, type Half, type Landmark } from './fieldGrid'

export interface CalPoint {
  id: string
  landmark: Landmark
  /** Video pixels, or null until tapped. */
  image: Point | null
}

export interface YardLinePick {
  yardLine: number
  half: Half
}

export interface Calibration {
  lineA: YardLinePick
  lineB: YardLinePick
  points: CalPoint[]
  activeId: string | null
}

export const GUIDED_IDS = ['a-near', 'a-far', 'b-far', 'b-near'] as const

export function initialCalibration(
  lineA: YardLinePick = { yardLine: 40, half: 'left' },
  lineB: YardLinePick = { yardLine: 40, half: 'right' },
): Calibration {
  const marks = guidedLandmarks(lineA, lineB)
  return {
    lineA,
    lineB,
    points: GUIDED_IDS.map((id, i) => ({ id, landmark: marks[i]!, image: null })),
    activeId: GUIDED_IDS[0],
  }
}

/** Change the two guided yard lines; taps already placed stay where they are. */
export function setLines(cal: Calibration, lineA: YardLinePick, lineB: YardLinePick): Calibration {
  const marks = guidedLandmarks(lineA, lineB)
  return {
    ...cal,
    lineA,
    lineB,
    points: cal.points.map((p) => {
      const landmark = marks[(GUIDED_IDS as readonly string[]).indexOf(p.id)]
      return landmark ? { ...p, landmark } : p
    }),
  }
}

/** Place (or move) a point. The active point moves on to the next one not yet tapped. */
export function placePoint(cal: Calibration, id: string, image: Point): Calibration {
  const points = cal.points.map((p) => (p.id === id ? { ...p, image } : p))
  const wasNew = cal.points.find((p) => p.id === id)?.image == null
  const next = wasNew ? (points.find((p) => p.image == null)?.id ?? null) : cal.activeId
  return { ...cal, points, activeId: next }
}

export function clearPoint(cal: Calibration, id: string): Calibration {
  return {
    ...cal,
    points: cal.points.map((p) => (p.id === id ? { ...p, image: null } : p)),
    activeId: id,
  }
}

export function selectPoint(cal: Calibration, id: string | null): Calibration {
  return { ...cal, activeId: id }
}

/** An extra landmark beyond the guided four. More points average out tap error. */
export function addPoint(cal: Calibration, landmark: Landmark): Calibration {
  const used = cal.points.map((p) => Number(/^extra-(\d+)$/.exec(p.id)?.[1] ?? 0))
  const id = `extra-${Math.max(0, ...used) + 1}`
  return { ...cal, points: [...cal.points, { id, landmark, image: null }], activeId: id }
}

export function removePoint(cal: Calibration, id: string): Calibration {
  if ((GUIDED_IDS as readonly string[]).includes(id)) return clearPoint(cal, id)
  return {
    ...cal,
    points: cal.points.filter((p) => p.id !== id),
    activeId: cal.activeId === id ? null : cal.activeId,
  }
}

/** Taps placed but not yet calibrated: drop them, keep the landmarks. For a new clip. */
export function resetTaps(cal: Calibration): Calibration {
  return {
    ...cal,
    points: cal.points.map((p) => ({ ...p, image: null })),
    activeId: cal.points[0]?.id ?? null,
  }
}

export type Solved =
  | { status: 'waiting'; placed: number; needed: number }
  | { status: 'error'; message: string }
  | {
      status: 'ok'
      H: Mat3
      /** Yards between each placed tap's projection and its landmark, by point id. */
      residual: Record<string, number>
      maxResidual: number
      /** A tapped field point, used to orient the inverse for drawing. */
      anchor: Point
    }

export function solve(cal: Calibration, cfg: FieldConfig): Solved {
  const placed = cal.points.filter((p): p is CalPoint & { image: Point } => p.image != null)
  if (placed.length < MIN_POINTS) {
    return { status: 'waiting', placed: placed.length, needed: MIN_POINTS }
  }
  const pairs = placed.map((p) => ({ image: p.image, field: landmarkPoint(p.landmark, cfg) }))
  try {
    const H = calibrate(pairs)
    const errs = residuals(H, pairs)
    return {
      status: 'ok',
      H,
      residual: Object.fromEntries(placed.map((p, i) => [p.id, errs[i] ?? 0])),
      maxResidual: Math.max(...errs),
      anchor: pairs[0]!.field,
    }
  } catch (err) {
    if (err instanceof CalibrationError) return { status: 'error', message: err.message }
    throw err
  }
}

/** "left 32 · 21.4 yd off near sideline": a field point read the way a coach reads film. */
export function describeFieldPoint(p: Point): string {
  // Round first, so a point a hair off the 50 reads "50" rather than "right 50.0".
  const fromLeft = Math.round((p.x - 10) * 10) / 10
  const line =
    fromLeft < 0
      ? 'left end zone'
      : fromLeft > 100
        ? 'right end zone'
        : fromLeft === 50
          ? '50'
          : fromLeft < 50
            ? `left ${fromLeft.toFixed(1)}`
            : `right ${(100 - fromLeft).toFixed(1)}`
  return `${line} · ${p.y.toFixed(1)} yd off near sideline`
}
