/**
 * Chart one play with no taps, on the coach's computer: read the clip once, and from it find
 * the snap, fit the field from the paint, find the ball, split the teams by jersey colour,
 * track everyone and name the formation, routes and play type.
 *
 * Each step that can't be done from the film stops with `NeedsTap`, naming the step, so the
 * page can ask for the one tap (and the run can be logged as "needed a person here").
 *
 * The pieces are pure and tested on their own (`autoSnap`, `autoCalibrate`, `fieldFollow`,
 * `autoBall`, `track`, `autoChart`); this file only strings them together over the decoder.
 */

import type { FieldConfig } from '../field/fieldConfig'
import { autoCalibrate } from '../vision/autoCalibrate'
import { autoChart, assignRoles, type AutoChart } from '../vision/autoChart'
import { findSnapSpot } from '../vision/autoBall'
import { findSnap } from '../vision/autoSnap'
import { project, type Mat3, type Point } from '../vision/calibrate'
import type { SampledFrame } from '../vision/decode'
import { FieldFollower } from '../vision/fieldFollow'
import { proposeCalibration } from '../vision/lineSnap'
import type { SnapSpot } from '../vision/seed'
import {
  footPoint,
  track,
  type FrameDetections,
  type SeedPlayer,
  type TrackResult,
} from '../vision/track'
import type { Position } from '../play/types'
import { fullSizeH, jerseyColor, scaledH, splitTeams, type Rgb } from './trackTest'

export type AutoStep = 'snap' | 'field' | 'ball' | 'teams' | 'players'

/** How each step got done: from the film, from a hint the page gave, or by the coach. */
export type StepSource = 'film' | 'hint' | 'coach'

export class NeedsTap extends Error {
  override name = 'NeedsTap'
  constructor(
    readonly step: AutoStep,
    message: string,
    /** What was found before the stop, so the coach picks up from there. */
    readonly partial: { snapT?: number; H0?: Mat3 } = {},
  ) {
    super(message)
  }
}

export interface TeamColors {
  ours: Rgb
  theirs: Rgb
}

export interface DetectorLike {
  detect(
    frame: VideoFrame | ImageBitmap,
    at: { frameIndex: number; t: number },
  ): Promise<{ result: { t: number; detections: FrameDetections['detections'] } }>
}

export interface AutoPlayInput {
  frames: AsyncIterable<SampledFrame>
  detector: DetectorLike
  cfg: FieldConfig
  /** Jersey colours the coach gave when loading the game. */
  colors?: TeamColors | null
  /** A snap the coach (or an earlier run) already set, clip seconds. */
  snapT?: number | null
  /** The last field fit for this camera (full-size pixels): tried before reading the paint. */
  previousH?: Mat3 | null
  /** Seconds of the clip searched for the snap. Default 4. */
  snapSearch?: number
  onProgress?: (t: number) => void
}

export interface AutoPlay {
  snapT: number
  /** Image → field at the snap, full-size pixels. */
  H0: Mat3
  spot: SnapSpot
  seeds: SeedPlayer[]
  tracks: TrackResult
  /** Field fit per tracked frame, full-size pixels. */
  fits: { times: number[]; Hs: Mat3[] }
  chart: AutoChart | null
  /** Whether our team (by colour) had the ball; null without colours. */
  oursOn: 'offense' | 'defense' | null
  steps: Record<AutoStep, StepSource>
  notes: string[]
}

/** Width the field is read at: enough for the paint, quick to scan. */
const FIT_WIDTH = 640

const colorDist = (a: Rgb, b: Rgb) => (a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2

/** Hex `#rrggbb` to RGB. */
export function hexColor(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim())
  return m ? { r: parseInt(m[1]!, 16), g: parseInt(m[2]!, 16), b: parseInt(m[3]!, 16) } : null
}

/** Positions for the seeds from where they stand, so the editor shows real labels. */
export function positionsFor(
  players: readonly { id: string; team: 'offense' | 'defense'; at: Point }[],
  spot: SnapSpot,
): Map<string, Position> {
  const out = new Map<string, Position>()
  const rel = (p: Point) => ({
    dx: spot.direction * (p.x - spot.losX),
    dy: spot.direction * (p.y - spot.ballY),
  })
  const offense = players
    .filter((p) => p.team === 'offense')
    .map((p) => ({ id: p.id, ...rel(p.at) }))
  const roles = assignRoles(offense)
  const line = offense.filter((a) => roles.get(a.id) === 'OL').sort((a, b) => b.dy - a.dy)
  const linePos: Position[] = ['LT', 'LG', 'C', 'RG', 'RT']
  line.forEach((a, i) => out.set(a.id, linePos[i] ?? 'C'))
  for (const a of offense) {
    const r = roles.get(a.id)
    if (r === 'QB' || r === 'RB' || r === 'TE' || r === 'WR') out.set(a.id, r)
  }
  for (const p of players.filter((q) => q.team === 'defense')) {
    const { dx, dy } = rel(p.at)
    const pos: Position =
      dx < 2.2 && Math.abs(dy) < 6
        ? 'DT'
        : dx < 2.2
          ? 'DE'
          : dx < 7.5 && Math.abs(dy) < 9
            ? 'LB'
            : dx >= 9
              ? 'S'
              : 'CB'
    out.set(p.id, pos)
  }
  return out
}

export async function autoPlay(input: AutoPlayInput): Promise<AutoPlay> {
  const { cfg } = input
  const search = input.snapSearch ?? 4
  const notes: string[] = []
  const steps: Record<AutoStep, StepSource> = {
    snap: 'film',
    field: 'film',
    ball: 'film',
    teams: input.colors ? 'hint' : 'film',
    players: 'film',
  }

  const frames: FrameDetections[] = []
  const Hs: (Mat3 | null)[] = []
  const colors: (Rgb | null)[][] = []
  let follower: FieldFollower | null = null
  let canvas: OffscreenCanvas | null = null
  let s = 1
  let tries = 0
  for await (const f of input.frames) {
    s = Math.min(1, FIT_WIDTH / f.width)
    const w = Math.round(f.width * s)
    const h = Math.round(f.height * s)
    canvas ??= new OffscreenCanvas(w, h)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    let img: ImageData | null = null
    if (ctx) {
      ctx.drawImage(f.frame, 0, 0, w, h)
      img = ctx.getImageData(0, 0, w, h)
    }
    let H: Mat3 | null = null
    if (img) {
      if (follower) {
        H = fullSizeH(follower.next(img).H, s)
      } else if (tries % 3 === 0) {
        // Not fitted yet: the last fit for this camera first, then the paint alone.
        let found: Mat3 | null = null
        if (input.previousH) {
          const p = proposeCalibration(img, scaledH(input.previousH, s), cfg)
          if (p) {
            found = p.H
            steps.field = 'hint'
          }
        }
        if (!found) {
          const a = autoCalibrate(img, cfg)
          if (a) {
            found = a.H
            steps.field = 'film'
          }
        }
        if (found) {
          follower = new FieldFollower(found, { cfg })
          H = fullSizeH(found, s)
        }
      }
      if (!follower) tries++
    }
    // The detector closes the frame, so the copy above is taken first.
    const { result } = await input.detector.detect(f.frame, { frameIndex: f.index, t: f.t })
    frames.push({ t: result.t, detections: result.detections })
    Hs.push(H)
    colors.push(
      result.detections.map((d) =>
        img && f.t <= search + 1
          ? jerseyColor(img, { x: d.box.x * s, y: d.box.y * s, w: d.box.w * s, h: d.box.h * s })
          : null,
      ),
    )
    input.onProgress?.(f.t)
  }
  if (frames.length === 0) throw new Error('No frames could be read from this clip.')

  // The snap.
  let snapT = input.snapT ?? null
  if (snapT != null) steps.snap = 'hint'
  else {
    const guess = findSnap(frames, { maxSeconds: search })
    if (guess == null) throw new NeedsTap('snap', 'No clear snap in the first seconds.')
    snapT = guess.t
    if (guess.confidence < 0.5) notes.push('The snap was a close call.')
  }
  let idx = frames.findIndex((f) => f.t >= snapT! - 0.06)
  if (idx < 0) idx = 0
  // Field at the snap: the nearest fitted frame from there on.
  while (idx < frames.length && Hs[idx] == null) idx++
  if (idx >= frames.length)
    throw new NeedsTap('field', 'The yard lines and hashes could not be read.', { snapT })
  const H0 = Hs[idx]!
  const snapFrame = frames[idx]!

  // Players at the snap, in yards, with their jersey colours.
  const found = snapFrame.detections
    .map((d, k) => ({ d, k, at: project(H0, footPoint(d)) }))
    .filter(
      ({ d, at }) =>
        d.score >= 0.3 &&
        Number.isFinite(at.x) &&
        Number.isFinite(at.y) &&
        at.y > -3 &&
        at.y < 56.3,
    )
    .sort((a, b) => b.d.score - a.d.score)
    .slice(0, 24)
  if (found.length < 10) {
    throw new NeedsTap('players', `Only ${found.length} players were found at the snap.`, {
      snapT,
      H0,
    })
  }
  const jersey = found.map(({ k }) => colors[idx]?.[k] ?? null)
  let teams: number[]
  if (input.colors) {
    const { ours, theirs } = input.colors
    teams = jersey.map((c) => (c == null ? -1 : colorDist(c, ours) <= colorDist(c, theirs) ? 0 : 1))
  } else {
    teams = splitTeams(jersey.map((c) => c ?? { r: 128, g: 128, b: 128 }))
  }

  const ball = findSnapSpot(
    found.map(({ at }, i) => ({ at, ...(teams[i]! >= 0 ? { team: teams[i]! } : {}) })),
  )
  if (ball == null)
    throw new NeedsTap('ball', 'The line of scrimmage could not be found.', { snapT, H0 })
  const spot = ball.spot
  if (ball.confidence < 0.5) notes.push('Which way the offense went was a close call.')

  // Offense and defense: by colour when it settled it, else by side of the line.
  const offenseColor = ball.offenseTeam
  const teamOf = (i: number): 'offense' | 'defense' => {
    if (offenseColor != null && teams[i]! >= 0)
      return teams[i] === offenseColor ? 'offense' : 'defense'
    return spot.direction * (found[i]!.at.x - spot.losX) <= 0 ? 'offense' : 'defense'
  }
  const placed = found.map(({ at }, i) => ({ id: `p${i + 1}`, team: teamOf(i), at }))
  const positions = positionsFor(placed, spot)
  const seeds: SeedPlayer[] = placed.map((p) => ({
    id: p.id,
    team: p.team,
    position: positions.get(p.id) ?? (p.team === 'offense' ? 'WR' : 'CB'),
    at: p.at,
  }))
  let oursOn: AutoPlay['oursOn'] = null
  if (input.colors && offenseColor != null) oursOn = offenseColor === 0 ? 'offense' : 'defense'
  else if (input.colors) steps.teams = 'coach'

  const after = frames.slice(idx)
  const afterH = Hs.slice(idx).map(
    (H, i, all) =>
      H ??
      all
        .slice(0, i)
        .reverse()
        .find((x) => x != null) ??
      H0,
  )
  const tracks = track((_f, i) => afterH[i]!, seeds, after, { snapT: snapFrame.t })
  const chart = autoChart(tracks, spot)
  if (chart == null) notes.push('Too few offensive players were tracked to name the formation.')

  return {
    snapT: snapFrame.t,
    H0,
    spot,
    seeds,
    tracks,
    fits: { times: after.map((f) => f.t), Hs: afterH },
    chart,
    oursOn,
    steps,
    notes,
  }
}
