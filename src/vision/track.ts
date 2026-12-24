/**
 * Track the 22 from the snap (issue #102).
 *
 * Pure and dependency-free apart from the calibration maths, so it runs in a worker or a test.
 * Every player gets a known identity at the snap (see `seed.ts`). Each frame, detections are
 * projected from video pixels to field yards with the clip's homography, then matched to those
 * identities: one constant-velocity Kalman filter per identity predicts where the player should
 * be, and an optimal (Hungarian) assignment with Mahalanobis gating decides who is who. A player
 * nobody's detection fits coasts on the prediction for a moment, then is marked lost until a
 * detection fits again.
 *
 * Field yards are the play JSON space (`play/coords.ts`): x 0–120 along the field, y 0–53.333
 * across it, y = 0 the right sideline. Times are seconds on the clip's own clock.
 */

import { FIELD_LENGTH, FIELD_WIDTH } from '../play/coords'
import type { Position } from '../play/types'
import type { Mat3, Point } from './calibrate'

// ---------------------------------------------------------------------------------------------
// Input: what the detector (#101) hands the tracker.
// ---------------------------------------------------------------------------------------------

/**
 * One person the detector found in one frame. Everything is in the video's own pixels
 * (`videoWidth` × `videoHeight`, origin top-left), the same space calibration taps use.
 * Shaped like `Detection` in `detection.ts` (#101), so detector output passes straight in.
 */
export interface Detection {
  /** Axis-aligned box: top-left corner plus width and height, in pixels. */
  box: { x: number; y: number; w: number; h: number }
  /** Detector confidence, 0–1. */
  score: number
  /**
   * Where the player touches the ground, in pixels. Defaults to the bottom-centre of the box,
   * which is what the homography (a ground-plane mapping) needs. Set it if the detector knows
   * better, for example from pose keypoints.
   */
  foot?: Point
}

/**
 * Every detection in one decoded frame. Frames must be passed in time order. The detector's
 * `FrameDetections` (#101) also carries frame index and size; the tracker needs only these.
 */
export interface FrameDetections {
  /** Seconds on the clip's clock (`HTMLVideoElement.currentTime` / `VideoFrame.timestamp`). */
  t: number
  detections: readonly Detection[]
}

/** Ground point of a detection: its `foot`, or the bottom-centre of its box. */
export function footPoint(d: Detection): Point {
  return d.foot ?? { x: d.box.x + d.box.w / 2, y: d.box.y + d.box.h }
}

// ---------------------------------------------------------------------------------------------
// Identities at the snap.
// ---------------------------------------------------------------------------------------------

export type Team = 'offense' | 'defense'

/** One player with a known identity at the snap, placed in field yards. */
export interface SeedPlayer {
  /** Stable id, unique in the clip (`seed.ts` uses `o:<slot>` and `d:<slot>`). */
  id: string
  team: Team
  position: Position
  jersey?: number
  at: Point
}

/**
 * `track`: follow the player with the filter. `template`: don't track him; he stays on his
 * template spot (the seed, or `TrackOptions.template`), but still claims the detection nearest
 * that spot so it can't be stolen by someone who is tracked. Meant for linemen, whose boxes
 * merge in the pile.
 */
export type TrackMode = 'track' | 'template'

export const LINEMEN: readonly Position[] = ['LT', 'LG', 'C', 'RG', 'RT']

// ---------------------------------------------------------------------------------------------
// Output.
// ---------------------------------------------------------------------------------------------

/**
 * - `detected`: a detection was matched to this player in this frame.
 * - `predicted`: no detection fitted, the point is the filter's prediction (short occlusions).
 * - `lost`: nothing has fitted for longer than `maxCoast`; the point is the last estimate, held.
 * - `template`: the player is in `template` mode; the point is his template spot.
 */
export type PointState = 'detected' | 'predicted' | 'lost' | 'template'

export interface TrackPoint {
  t: number
  x: number
  y: number
  /** 0–1. How much to trust this point; the review UI should ask about low ones first. */
  conf: number
  state: PointState
}

/** A stretch of frames where the player was lost, by frame time (inclusive). */
export interface Stretch {
  from: number
  to: number
}

export interface IdentityTrack {
  id: string
  team: Team
  position: Position
  jersey?: number
  mode: TrackMode
  /** One point per frame from the snap on. */
  points: TrackPoint[]
  lost: Stretch[]
}

export interface TrackResult {
  /** Time of the first frame tracked (the snap). */
  t0: number
  players: IdentityTrack[]
}

// ---------------------------------------------------------------------------------------------
// Options.
// ---------------------------------------------------------------------------------------------

export interface TrackOptions {
  /** Frames before this time are ignored. Defaults to the first frame's time. */
  snapT?: number
  /** Per-position mode; positions not listed are tracked. E.g. `{ LT: 'template', ... }`. */
  modes?: Partial<Record<Position, TrackMode>>
  /**
   * Template spot for a `template` player at time t, in yards. Defaults to his seed spot.
   * Return undefined to fall back to the seed.
   */
  template?: (id: string, t: number) => Point | undefined
  /** Detections scoring below this are dropped. Default 0.3. */
  minScore?: number
  /** Std of a player's acceleration, yd/s². Default 6 (a cut is ~10–15 yd/s²). */
  accelStd?: number
  /** Foot-point pixel noise as a fraction of box height. Default 0.04. */
  footNoise?: number
  /** Lower bound on foot-point pixel noise. Default 1.5 px. */
  minFootNoisePx?: number
  /** Floor on measurement noise in yards, on top of the projected pixel noise. Default 0.3. */
  minMeasureStd?: number
  /** Std of the seed spot, yards. Default 1. */
  seedStd?: number
  /** Std of the velocity at the snap, yd/s. Default 1.5. */
  seedVelocityStd?: number
  /** Cap on position std, yards, so a lost player's gate can't swallow the field. Default 1.5. */
  maxPositionStd?: number
  /** Squared Mahalanobis gate (χ², 2 dof). Default 9.21 (99%). */
  gate?: number
  /** Seconds a player can go unmatched on the prediction before he is lost. Default 0.6. */
  maxCoast?: number
  /** Std a template player's spot is trusted to, yards. Default 1. */
  templateStd?: number
  /** Confidence reported for template points. Default 0.5. */
  templateConfidence?: number
}

const DEFAULTS = {
  minScore: 0.3,
  accelStd: 6,
  footNoise: 0.04,
  minFootNoisePx: 1.5,
  minMeasureStd: 0.3,
  seedStd: 1,
  seedVelocityStd: 1.5,
  maxPositionStd: 1.5,
  gate: 9.21,
  maxCoast: 0.6,
  templateStd: 1,
  templateConfidence: 0.5,
} satisfies Partial<TrackOptions>

// ---------------------------------------------------------------------------------------------
// Projection.
// ---------------------------------------------------------------------------------------------

/** A detection on the field: position in yards and its 2×2 covariance [xx, xy, yy]. */
export interface FieldDetection {
  at: Point
  cov: [number, number, number]
  score: number
}

/** How far off the field a projected foot may land and still count (yards). */
const FIELD_MARGIN = 5

/**
 * Project a frame's detections to yards. The pixel noise of each foot point is carried through
 * the homography's Jacobian, so a player far from the camera (where a pixel spans more yards)
 * gets a wider covariance. Detections below `minScore`, past the horizon or off the field are
 * dropped.
 */
export function projectDetections(
  H: Mat3,
  detections: readonly Detection[],
  options: TrackOptions = {},
): FieldDetection[] {
  const o = { ...DEFAULTS, ...options }
  const out: FieldDetection[] = []
  for (const d of detections) {
    if (!(d.score >= o.minScore)) continue
    const p = footPoint(d)
    const a = H[0] * p.x + H[1] * p.y + H[2]
    const b = H[3] * p.x + H[4] * p.y + H[5]
    const w = H[6] * p.x + H[7] * p.y + H[8]
    if (!(w > 1e-12)) continue
    const x = a / w
    const y = b / w
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < -FIELD_MARGIN ||
      x > FIELD_LENGTH + FIELD_MARGIN ||
      y < -FIELD_MARGIN ||
      y > FIELD_WIDTH + FIELD_MARGIN
    ) {
      continue
    }
    // Jacobian of (a/w, b/w) with respect to the pixel.
    const w2 = w * w
    const j00 = (H[0] * w - a * H[6]) / w2
    const j01 = (H[1] * w - a * H[7]) / w2
    const j10 = (H[3] * w - b * H[6]) / w2
    const j11 = (H[4] * w - b * H[7]) / w2
    const s = Math.max(o.minFootNoisePx, o.footNoise * d.box.h)
    const s2 = s * s
    const floor = o.minMeasureStd * o.minMeasureStd
    out.push({
      at: { x, y },
      cov: [
        s2 * (j00 * j00 + j01 * j01) + floor,
        s2 * (j00 * j10 + j01 * j11),
        s2 * (j10 * j10 + j11 * j11) + floor,
      ],
      score: d.score,
    })
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Assignment.
// ---------------------------------------------------------------------------------------------

/**
 * Minimum-cost assignment (Hungarian / Kuhn–Munkres with potentials, O(n²m)). `cost` is
 * n rows × m columns with n ≤ m and finite entries. Returns the column for each row.
 */
export function hungarian(cost: readonly (readonly number[])[]): number[] {
  const n = cost.length
  if (n === 0) return []
  const m = cost[0]!.length
  if (m < n) throw new Error('hungarian: need at least as many columns as rows')
  const u = new Float64Array(n + 1)
  const v = new Float64Array(m + 1)
  const p = new Int32Array(m + 1)
  const way = new Int32Array(m + 1)
  for (let i = 1; i <= n; i++) {
    p[0] = i
    let j0 = 0
    const minv = new Float64Array(m + 1).fill(Infinity)
    const used = new Uint8Array(m + 1)
    do {
      used[j0] = 1
      const i0 = p[j0]!
      const row = cost[i0 - 1]!
      let delta = Infinity
      let j1 = 0
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue
        const cur = row[j - 1]! - u[i0]! - v[j]!
        if (cur < minv[j]!) {
          minv[j] = cur
          way[j] = j0
        }
        if (minv[j]! < delta) {
          delta = minv[j]!
          j1 = j
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[p[j]!]! += delta
          v[j]! -= delta
        } else {
          minv[j]! -= delta
        }
      }
      j0 = j1
    } while (p[j0] !== 0)
    do {
      const j1 = way[j0]!
      p[j0] = p[j1]!
      j0 = j1
    } while (j0 !== 0)
  }
  const result = new Array<number>(n).fill(-1)
  for (let j = 1; j <= m; j++) if (p[j]! > 0) result[p[j]! - 1] = j - 1
  return result
}

// ---------------------------------------------------------------------------------------------
// Constant-velocity Kalman filter. State [x, y, vx, vy], covariance 4×4 row-major.
// ---------------------------------------------------------------------------------------------

interface Filter {
  s: Float64Array
  P: Float64Array
}

function newFilter(at: Point, posStd: number, velStd: number): Filter {
  const P = new Float64Array(16)
  P[0] = P[5] = posStd * posStd
  P[10] = P[15] = velStd * velStd
  return { s: Float64Array.of(at.x, at.y, 0, 0), P }
}

function predict(f: Filter, dt: number, accelStd: number, maxPosVar: number): void {
  if (dt > 0) {
    const { s, P } = f
    s[0]! += dt * s[2]!
    s[1]! += dt * s[3]!
    // P ← F P Fᵀ with F = [[I, dt·I], [0, I]].
    const n = new Float64Array(16)
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        // (F P)[r][c]
        n[r * 4 + c] = P[r * 4 + c]! + (r < 2 ? dt * P[(r + 2) * 4 + c]! : 0)
      }
    }
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        // (F P Fᵀ)[r][c] = (FP)[r][c] + dt·(FP)[r][c+2] for c < 2
        P[r * 4 + c] = n[r * 4 + c]! + (c < 2 ? dt * n[r * 4 + c + 2]! : 0)
      }
    }
    const q = accelStd * accelStd
    const q11 = (q * dt ** 4) / 4
    const q13 = (q * dt ** 3) / 2
    const q33 = q * dt * dt
    P[0]! += q11
    P[5]! += q11
    P[2]! += q13
    P[8]! += q13
    P[7]! += q13
    P[13]! += q13
    P[10]! += q33
    P[15]! += q33
  }
  capPosition(f, maxPosVar)
}

/** Scale the position block (and its cross terms) down so neither variance passes the cap. */
function capPosition(f: Filter, maxVar: number): void {
  const { P } = f
  for (const k of [0, 1]) {
    const v = P[k * 5]!
    if (v <= maxVar) continue
    const r = Math.sqrt(maxVar / v)
    for (let c = 0; c < 4; c++) {
      P[k * 4 + c]! *= r
      P[c * 4 + k]! *= r
    }
  }
}

/** Innovation of a measurement against the filter: residual, S, S⁻¹, d², ln det S. */
interface Innovation {
  rx: number
  ry: number
  si: [number, number, number]
  d2: number
  logDet: number
}

function innovation(
  pos: Point,
  pcov: [number, number, number],
  z: Point,
  r: [number, number, number],
): Innovation | null {
  const s00 = pcov[0] + r[0]
  const s01 = pcov[1] + r[1]
  const s11 = pcov[2] + r[2]
  const det = s00 * s11 - s01 * s01
  if (!(det > 1e-12)) return null
  const si: [number, number, number] = [s11 / det, -s01 / det, s00 / det]
  const rx = z.x - pos.x
  const ry = z.y - pos.y
  const d2 = rx * rx * si[0] + 2 * rx * ry * si[1] + ry * ry * si[2]
  return { rx, ry, si, d2, logDet: Math.log(det) }
}

function update(f: Filter, inn: Innovation): void {
  const { s, P } = f
  // K = P Hᵀ S⁻¹, with H picking x and y: P Hᵀ is P's first two columns.
  const K = new Float64Array(8)
  for (let r = 0; r < 4; r++) {
    const a = P[r * 4]!
    const b = P[r * 4 + 1]!
    K[r * 2] = a * inn.si[0] + b * inn.si[1]
    K[r * 2 + 1] = a * inn.si[1] + b * inn.si[2]
  }
  for (let r = 0; r < 4; r++) s[r]! += K[r * 2]! * inn.rx + K[r * 2 + 1]! * inn.ry
  // P ← (I − K H) P: subtract K · (rows 0 and 1 of P).
  const n = new Float64Array(16)
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      n[r * 4 + c] = P[r * 4 + c]! - K[r * 2]! * P[c]! - K[r * 2 + 1]! * P[4 + c]!
    }
  }
  // Re-symmetrise against round-off.
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) P[r * 4 + c] = (n[r * 4 + c]! + n[c * 4 + r]!) / 2
  }
}

// ---------------------------------------------------------------------------------------------
// The tracker.
// ---------------------------------------------------------------------------------------------

interface Live {
  seed: SeedPlayer
  mode: TrackMode
  f: Filter
  lastMatch: number
  lastConf: number
  out: IdentityTrack
}

/** Too large to ever win, finite so the Hungarian maths stays exact. */
const BLOCKED = 1e9

/**
 * Image → field for each frame: one matrix for the whole clip (the snap calibration, right for a
 * locked-off camera), or a function giving each frame its own (from `FieldFollower`, for a camera
 * that pans and zooms).
 */
export type FrameHomography = Mat3 | ((frame: FrameDetections, index: number) => Mat3)

/**
 * Track the seeded players through the clip. `frames` must be in time order; `H` maps video
 * pixels to field yards (from `calibrate`), for the whole clip or per frame. Returns one point
 * per frame per player, from the snap on, and the stretches where each player was lost.
 */
export function track(
  H: FrameHomography,
  seeds: readonly SeedPlayer[],
  frames: readonly FrameDetections[],
  options: TrackOptions = {},
): TrackResult {
  const o = { ...DEFAULTS, ...options }
  const snapT = options.snapT ?? frames[0]?.t ?? 0
  const maxPosVar = o.maxPositionStd * o.maxPositionStd
  const templateVar = o.templateStd * o.templateStd

  const live: Live[] = seeds.map((seed) => {
    const mode = o.modes?.[seed.position] ?? 'track'
    return {
      seed,
      mode,
      f: newFilter(seed.at, o.seedStd, o.seedVelocityStd),
      lastMatch: snapT,
      lastConf: 1,
      out: {
        id: seed.id,
        team: seed.team,
        position: seed.position,
        ...(seed.jersey != null ? { jersey: seed.jersey } : {}),
        mode,
        points: [],
        lost: [],
      },
    }
  })

  let prevT = snapT
  for (const [index, frame] of frames.entries()) {
    if (frame.t < snapT) continue
    const dt = Math.max(0, frame.t - prevT)
    prevT = frame.t
    const frameH = typeof H === 'function' ? H(frame, index) : H
    const dets = projectDetections(frameH, frame.detections, o)

    // Predict, and work out where each row sits this frame.
    const rows = live.map((p) => {
      if (p.mode === 'template') {
        const at = o.template?.(p.seed.id, frame.t) ?? p.seed.at
        return { at, cov: [templateVar, 0, templateVar] as [number, number, number] }
      }
      const lostNow = frame.t - p.lastMatch > o.maxCoast
      if (lostNow) {
        // A lost player stops drifting on his last velocity.
        p.f.s[2] = 0
        p.f.s[3] = 0
      }
      predict(p.f, dt, o.accelStd, maxPosVar)
      return {
        at: { x: p.f.s[0]!, y: p.f.s[1]! },
        cov: [p.f.P[0]!, p.f.P[1]!, p.f.P[5]!] as [number, number, number],
      }
    })

    // Cost = −2 ln likelihood (up to a constant): d² + ln det S, so a tight track beats a
    // loose one to the same detection. Detections outside the gate are blocked. Each row also
    // has its own "miss" column, priced so any detection inside its gate beats missing.
    const n = live.length
    const m = dets.length
    const innovations: (Innovation | null)[][] = rows.map((row) =>
      dets.map((d) => {
        const inn = innovation(row.at, row.cov, d.at, d.cov)
        return inn && inn.d2 <= o.gate ? inn : null
      }),
    )
    const missCost = innovations.map((rowInn, i) => {
      const row = rows[i]!
      const floor = o.minMeasureStd * o.minMeasureStd
      let logDet = Math.log(
        Math.max(1e-12, (row.cov[0] + floor) * (row.cov[2] + floor) - row.cov[1] * row.cov[1]),
      )
      for (const inn of rowInn) if (inn) logDet = Math.max(logDet, inn.logDet)
      return o.gate + logDet + 1e-6
    })
    const cost = innovations.map((rowInn, i) => {
      const line = new Array<number>(m + n).fill(BLOCKED)
      rowInn.forEach((inn, j) => {
        if (inn) line[j] = inn.d2 + inn.logDet
      })
      line[m + i] = missCost[i]!
      return line
    })
    const assignment = n > 0 ? hungarian(cost) : []

    live.forEach((p, i) => {
      const j = assignment[i]!
      const matched = j >= 0 && j < m ? j : -1
      const row = rows[i]!
      let point: TrackPoint
      if (matched >= 0) {
        const inn = innovations[i]![matched]!
        const mine = cost[i]![matched]!
        // The best alternative: another row taking this detection, this row taking another
        // detection, or a miss. Their cost gap is a log-likelihood ratio.
        let alt = missCost[i]!
        for (let k = 0; k < m; k++) if (k !== matched) alt = Math.min(alt, cost[i]![k]!)
        for (let r = 0; r < n; r++) if (r !== i) alt = Math.min(alt, cost[r]![matched]!)
        const sure = 1 / (1 + Math.exp(-(alt - mine) / 2))
        const conf = clamp01(dets[matched]!.score * sure)
        if (p.mode === 'template') {
          point = {
            t: frame.t,
            x: row.at.x,
            y: row.at.y,
            conf: o.templateConfidence,
            state: 'template',
          }
        } else {
          update(p.f, inn)
          p.lastMatch = frame.t
          p.lastConf = conf
          point = { t: frame.t, x: p.f.s[0]!, y: p.f.s[1]!, conf, state: 'detected' }
        }
      } else if (p.mode === 'template') {
        point = {
          t: frame.t,
          x: row.at.x,
          y: row.at.y,
          conf: o.templateConfidence,
          state: 'template',
        }
      } else {
        const since = frame.t - p.lastMatch
        const lostNow = since > o.maxCoast
        point = lostNow
          ? { t: frame.t, x: p.f.s[0]!, y: p.f.s[1]!, conf: 0, state: 'lost' }
          : {
              t: frame.t,
              x: p.f.s[0]!,
              y: p.f.s[1]!,
              conf: clamp01(0.5 * p.lastConf * Math.exp(-since / o.maxCoast)),
              state: 'predicted',
            }
      }
      p.out.points.push(point)
    })
  }

  for (const p of live) p.out.lost = lostStretches(p.out.points)
  return { t0: snapT, players: live.map((p) => p.out) }
}

/** Contiguous runs of `lost` points, by frame time. */
export function lostStretches(points: readonly TrackPoint[]): Stretch[] {
  const out: Stretch[] = []
  let open: Stretch | null = null
  for (const pt of points) {
    if (pt.state === 'lost') {
      if (open) open.to = pt.t
      else open = { from: pt.t, to: pt.t }
    } else if (open) {
      out.push(open)
      open = null
    }
  }
  if (open) out.push(open)
  return out
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

/** Convenience: every lineman in `template` mode. */
export const LINEMEN_ON_TEMPLATE: Partial<Record<Position, TrackMode>> = Object.fromEntries(
  LINEMEN.map((pos) => [pos, 'template' as const]),
)
