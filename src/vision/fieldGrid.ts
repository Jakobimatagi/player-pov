/**
 * Field landmarks for calibration and the field grid drawn over the video (issue #100).
 *
 * The coach names points the way they read them off the film: a yard line number, which half
 * of the field it's in as seen on screen (left or right of the 50), and the near or far hash.
 * Here "left" is the low-x goal line and "near" is the y = 0 sideline, so field +x runs left to
 * right on screen and +y away from the camera. Tracking (#102) can flip the field later if the
 * offense goes the other way.
 */
import { FIELD_LENGTH, FIELD_WIDTH } from '../play/coords'
import type { FieldConfig } from '../field/fieldConfig'
import { invert, projectW, type Mat3, type Point } from './calibrate'

export type Half = 'left' | 'right'
export type Across = 'near-hash' | 'far-hash' | 'near-sideline' | 'far-sideline'

export interface Landmark {
  /** Yard line number as painted, 0 (goal line) to 50. */
  yardLine: number
  /** Ignored for the 50. */
  half: Half
  across: Across
}

export const GOAL_LEFT = 10
export const GOAL_RIGHT = FIELD_LENGTH - 10

export function landmarkX(yardLine: number, half: Half): number {
  return half === 'left' ? GOAL_LEFT + yardLine : GOAL_RIGHT - yardLine
}

export function acrossY(across: Across, cfg: FieldConfig): number {
  switch (across) {
    case 'near-hash':
      return Math.min(...cfg.hashY)
    case 'far-hash':
      return Math.max(...cfg.hashY)
    case 'near-sideline':
      return 0
    case 'far-sideline':
      return FIELD_WIDTH
  }
}

export function landmarkPoint(mark: Landmark, cfg: FieldConfig): Point {
  return { x: landmarkX(mark.yardLine, mark.half), y: acrossY(mark.across, cfg) }
}

export function landmarkLabel(mark: Landmark): string {
  const line =
    mark.yardLine === 0
      ? `${mark.half} goal line`
      : mark.yardLine === 50
        ? '50'
        : `${mark.half} ${mark.yardLine}`
  return `${line} × ${mark.across.replace('-', ' ')}`
}

/**
 * The four taps that start a calibration: two yard lines where they cross both hashes. Points
 * on two lines and two hashes are never three-in-a-row, so they always fix the field.
 */
export function guidedLandmarks(
  a: { yardLine: number; half: Half },
  b: { yardLine: number; half: Half },
): Landmark[] {
  return [
    { ...a, across: 'near-hash' },
    { ...a, across: 'far-hash' },
    { ...b, across: 'far-hash' },
    { ...b, across: 'near-hash' },
  ]
}

export type GridKind = 'sideline' | 'goal-line' | 'yard-line' | 'hash'

export interface FieldSegment {
  kind: GridKind
  a: Point
  b: Point
}

const HASH_TICK = 2 / 3

/** Sidelines, goal lines, a line every 5 yards and a hash tick at every yard, all in yards. */
export function fieldGridSegments(cfg: FieldConfig): FieldSegment[] {
  const out: FieldSegment[] = [
    { kind: 'sideline', a: { x: 0, y: 0 }, b: { x: FIELD_LENGTH, y: 0 } },
    { kind: 'sideline', a: { x: 0, y: FIELD_WIDTH }, b: { x: FIELD_LENGTH, y: FIELD_WIDTH } },
  ]
  for (let x = GOAL_LEFT; x <= GOAL_RIGHT; x += 5) {
    out.push({
      kind: x === GOAL_LEFT || x === GOAL_RIGHT ? 'goal-line' : 'yard-line',
      a: { x, y: 0 },
      b: { x, y: FIELD_WIDTH },
    })
  }
  for (let x = GOAL_LEFT + 1; x < GOAL_RIGHT; x++) {
    if ((x - GOAL_LEFT) % 5 === 0) continue
    for (const y of cfg.hashY) {
      out.push({
        kind: 'hash',
        a: { x, y: y - HASH_TICK / 2 },
        b: { x, y: y + HASH_TICK / 2 },
      })
    }
  }
  return out
}

/**
 * Field → image matrix for drawing. A homography is only defined up to scale, so its sign is
 * set here: the field point `visible` (one the coach tapped) must come out with w > 0. Then any
 * field point with w ≤ 0 is behind the camera.
 */
export function fieldToImage(imageToField: Mat3, visible: Point): Mat3 {
  const inv = invert(imageToField)
  return projectW(inv, visible).w < 0 ? (inv.map((v) => -v) as Mat3) : inv
}

export interface ImagePolyline {
  kind: GridKind
  points: Point[]
}

/**
 * Draw field segments into the image with `fieldToImage` (the inverse calibration). Long lines
 * are sampled so the part behind the camera (w ≤ 0) can be dropped, and points far outside the
 * frame are cut so a line running to the horizon doesn't blow up the SVG.
 */
export function projectGrid(
  segments: readonly FieldSegment[],
  fieldToImage: Mat3,
  frame: { width: number; height: number },
): ImagePolyline[] {
  const limit = 4 * Math.max(frame.width, frame.height)
  const inside = (p: Point) =>
    p.x > -limit && p.x < frame.width + limit && p.y > -limit && p.y < frame.height + limit
  const out: ImagePolyline[] = []
  for (const seg of segments) {
    const length = Math.hypot(seg.b.x - seg.a.x, seg.b.y - seg.a.y)
    const steps = Math.max(1, Math.ceil(length / 2))
    let run: Point[] = []
    const flush = () => {
      if (run.length > 1) out.push({ kind: seg.kind, points: run })
      run = []
    }
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const q = projectW(fieldToImage, {
        x: seg.a.x + (seg.b.x - seg.a.x) * t,
        y: seg.a.y + (seg.b.y - seg.a.y) * t,
      })
      if (q.w > 1e-9 && Number.isFinite(q.x) && Number.isFinite(q.y) && inside(q)) run.push(q)
      else flush()
    }
    flush()
  }
  return out
}
