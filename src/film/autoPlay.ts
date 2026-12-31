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
import { autoCalibrateAnyRule, fieldRows, paintBitmap, paintPixels } from '../vision/autoCalibrate'
import { fieldConfig, type HashRule } from '../field/fieldConfig'
import {
  isReferee,
  mergeTiles,
  missingLinemen,
  specialTeams,
  puntLook,
  tilesOver,
  type Box,
  type SpecialTeams,
  inBounds,
  wrongShirts,
} from '../vision/snapPlayers'
import { autoChart, assignRoles, type AutoChart } from '../vision/autoChart'
import { findSnapSpot } from '../vision/autoBall'
import { findSnap } from '../vision/autoSnap'
import { findSnapOnField } from '../vision/snapOnField'
import { invert, project, type Mat3, type Point } from '../vision/calibrate'
import type { SampledFrame } from '../vision/decode'
import { FieldFollower, refitField } from '../vision/fieldFollow'
import { proposeCalibration, shiftCalibration } from '../vision/lineSnap'
import { carryYards, readYards, type Sample } from '../vision/yardAnchor'
import { defenseRoles } from '../vision/defenseRoles'
import { untangle } from '../vision/untangle'
import type { SnapSpot } from '../vision/seed'
import {
  footPoint,
  LINEMEN_ON_TEMPLATE,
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
    readonly partial: { snapT?: number; H0?: Mat3; hashRule?: HashRule } = {},
  ) {
    super(message)
  }
}

/** A kickoff, punt or field goal: not charted. */
/** Why a play was left uncharted: special teams (for now), or no play at all. */
export type SkipKind = SpecialTeams | 'special teams' | 'no play'

const SKIP_MESSAGE: Record<SkipKind, string> = {
  kickoff: "Looks like a kickoff. Special teams aren't charted yet.",
  'punt or field goal': "Looks like a punt or field goal. Special teams aren't charted yet.",
  'special teams': "Your breakdown says special teams. Those aren't charted yet.",
  'no play': 'No play here: it looks like the coin toss or a break in play.',
}

export class SkipPlay extends Error {
  override name = 'SkipPlay'
  constructor(
    readonly kind: SkipKind,
    /** What was found before the skip, so a second look can check it. */
    readonly partial: { snapT?: number; H0?: Mat3; spot?: SnapSpot; hashRule?: HashRule } = {},
  ) {
    super(SKIP_MESSAGE[kind])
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
  /** Whether that fit's yard lines were known (read from the paint or carried), not guessed. */
  previousKnown?: boolean
  /** Seconds of the clip searched for the snap. Default 9 (some clips start well before it). */
  snapSearch?: number
  /** The coach says this is a normal play: never skip it as a kick. */
  notKick?: boolean
  /**
   * Read the clip again from the start: used to take the snap frame at full size, for a closer
   * look at the line and to see referees' stripes. Without it the run works from the small copy.
   */
  reopen?: () => AsyncIterable<SampledFrame>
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
  /** The hash rule the field fit settled on. */
  hashRule: HashRule
  /** 0 to 1: how sure the snap is when the film found it; 1 when the coach set it. */
  snapConfidence: number
  /**
   * A kick the alignment looks like, though the play was charted anyway: the coach checks it.
   * Null for a normal play, or when the coach said it was one.
   */
  kickGuess: SpecialTeams | null
  /**
   * How the yard lines were told apart: the goal line, the painted numbers or the last play's
   * field. Null when nothing said which yard line is which: the line of scrimmage's yard line
   * is then a guess, right only up to 5-yard steps, and the coach sets it once.
   */
  yardFrom: 'goal line' | 'numbers' | 'last play' | null
}

/** Width the field is read at: enough for the paint, quick to scan. */
const FIT_WIDTH = 640

/** Seconds searched for the snap: coaches' clips often hold 5 or 6 seconds before it. */
export const SNAP_SEARCH_SECONDS = 9

/** Below this the snap is a best guess, kept but flagged for the coach to check. */
export const SURE_SNAP = 0.5

const RULE_NAME: Record<HashRule, string> = { NFHS: 'high school', NCAA: 'college', NFL: 'NFL' }

/** Every yard line the fit can label (it calls them multiples of 5). */
const LINES = Array.from({ length: 25 }, (_, i) => i * 5)

/** Whether a field point is paint in a frame, through a field fit (-1 when out of view). */
export function paintSample(img: ImageData, H: Mat3): Sample | null {
  const rows = fieldRows(img)
  if (!rows) return null
  const { width, height } = img
  const mask = paintBitmap(paintPixels(img, rows.top, rows.bottom), width, height)
  const Hi = invert(H)
  if (!Hi) return null
  return (x, y) => {
    const w = Hi[6] * x + Hi[7] * y + Hi[8]
    if (w <= 0) return -1
    const px = Math.floor((Hi[0] * x + Hi[1] * y + Hi[2]) / w)
    const py = Math.floor((Hi[3] * x + Hi[4] * y + Hi[5]) / w)
    if (px < 0 || px >= width || py < rows.top || py > rows.bottom || py >= height) return -1
    return mask[py * width + px] ? 1 : 0
  }
}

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
  // The box: the line and tight ends; the tackles bound the defensive tackles.
  const inside = offense
    .filter((a) => roles.get(a.id) === 'OL' || roles.get(a.id) === 'TE')
    .map((a) => a.dy)
  const tackles =
    line.length >= 2 ? { left: line[0]!.dy, right: line[line.length - 1]!.dy } : undefined
  const defense = players
    .filter((q) => q.team === 'defense')
    .map((p) => ({ id: p.id, ...rel(p.at) }))
  for (const [id, r] of defenseRoles(defense, inside, tackles)) out.set(id, r.position)
  return out
}

export async function autoPlay(input: AutoPlayInput): Promise<AutoPlay> {
  const { cfg } = input
  const search = input.snapSearch ?? SNAP_SEARCH_SECONDS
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
  let rule: HashRule = cfg.hashRule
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
        // The paint first: a field carried over from the last play can be a whole play off.
        const a = autoCalibrateAnyRule(img, rule)
        if (a) {
          found = a.H
          steps.field = 'film'
          if (a.rule !== rule) {
            notes.push(
              `The paint fits ${RULE_NAME[a.rule]} hashes better than ${RULE_NAME[rule]}, so it used those.`,
            )
            rule = a.rule
          }
        } else if (input.previousH) {
          // The last play's field, only when the paint here agrees with it closely.
          const p = proposeCalibration(img, scaledH(input.previousH, s), fieldConfig(rule))
          const check = p ? refitField(img, p.H, { cfg: fieldConfig(rule) }) : null
          if (p && p.used.length >= 8 && check?.ok && check.lines >= 3) {
            found = check.H
            steps.field = 'hint'
          }
        }
        if (found) {
          follower = new FieldFollower(found, { cfg: fieldConfig(rule) })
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
  let snapConfidence = 1
  if (snapT != null) steps.snap = 'hint'
  else {
    // In yards on the field first; in pixels where the field couldn't be read.
    const guess =
      findSnapOnField(frames, Hs, { maxSeconds: search }) ??
      findSnap(frames, { maxSeconds: search })
    if (guess == null) throw new NeedsTap('snap', 'No clear snap in the first seconds.')
    snapT = guess.t
    snapConfidence = guess.confidence
    if (guess.confidence < SURE_SNAP) notes.push('The snap was a close call: check it.')
  }
  let idx = frames.findIndex((f) => f.t >= snapT! - 0.06)
  if (idx < 0) idx = 0
  // Field at the snap: the nearest fitted frame from there on.
  while (idx < frames.length && Hs[idx] == null) idx++
  if (idx >= frames.length)
    throw new NeedsTap('field', 'The yard lines and hashes could not be read.', {
      snapT,
      hashRule: rule,
    })
  let H0 = Hs[idx]!
  const snapFrame = frames[idx]!

  // The snap frame at full size, when the clip can be read again: a closer look at the line
  // (the detector draws shoulder-to-shoulder linemen as one box) and referees' stripes.
  let full: { img: ImageData; frame: VideoFrame | ImageBitmap } | null = null
  if (input.reopen) {
    try {
      for await (const f of input.reopen()) {
        if (f.t < snapFrame.t - 0.03) {
          f.frame.close()
          continue
        }
        const c = new OffscreenCanvas(f.width, f.height)
        const ctx = c.getContext('2d', { willReadFrequently: true })
        if (ctx) {
          ctx.drawImage(f.frame, 0, 0)
          full = { img: ctx.getImageData(0, 0, f.width, f.height), frame: f.frame }
        } else f.frame.close()
        break
      }
    } catch {
      full = null
    }
  }

  // Which yard line is which: the fit is right only up to 5-yard steps. The goal line and the
  // painted numbers say, on the snap frame at full size; else the last play's field, when the
  // camera hasn't moved.
  let yardFrom: AutoPlay['yardFrom'] = null
  let yardShift: number | null = null
  const sample = full ? paintSample(full.img, H0) : null
  const read = sample ? readYards(sample, LINES, fieldConfig(rule).hashY) : null
  if (read) {
    yardShift = read.shift
    yardFrom = read.from
    notes.push(`The yard line comes from ${read.detail}.`)
  } else if (input.previousH && input.previousKnown) {
    const w = full?.img.width ?? 1920
    const h = full?.img.height ?? 1080
    const grid: Point[] = []
    for (let gx = 0.1; gx < 1; gx += 0.2)
      for (let gy = 0.5; gy < 1; gy += 0.15) grid.push({ x: w * gx, y: h * gy })
    const carried = carryYards(
      (p) => project(H0, p),
      (p) => project(input.previousH!, p),
      grid,
    )
    if (carried != null) {
      yardShift = carried
      yardFrom = 'last play'
      notes.push('The yard line carries over from the last play, with the camera where it was.')
    }
  }
  if (yardShift == null) {
    notes.push(
      "Which yard line this is couldn't be read from the film: set the line of scrimmage once.",
    )
  } else if (yardShift !== 0) {
    H0 = shiftCalibration(H0, yardShift)
    for (let i = 0; i < Hs.length; i++) if (Hs[i]) Hs[i] = shiftCalibration(Hs[i]!, yardShift)
  }

  type Det = FrameDetections['detections'][number]
  // On the field: the bench and the officials on the sideline stand outside it.
  const onField = (d: Det) => {
    const at = project(H0, footPoint(d))
    return d.score >= 0.3 && inBounds(at)
  }
  let dets: Det[] = snapFrame.detections.filter(onField)

  // Close-ups first: the whole frame at full size, in overlapping tiles, so linemen standing
  // shoulder to shoulder come out as separate players. Needs no ball spot.
  if (full && typeof createImageBitmap !== 'undefined' && full.img.width >= 960) {
    const fw = full.img.width
    const fh = full.img.height
    const feet = dets.map((d) => d.box)
    const area = feet.length
      ? (() => {
          const x0 = Math.max(0, Math.min(...feet.map((b) => b.x)) - 40)
          const y0 = Math.max(0, Math.min(...feet.map((b) => b.y)) - 40)
          const x1 = Math.min(fw, Math.max(...feet.map((b) => b.x + b.w)) + 40)
          const y1 = Math.min(fh, Math.max(...feet.map((b) => b.y + b.h)) + 40)
          return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
        })()
      : { x: 0, y: 0, w: fw, h: fh }
    const tiles: { rect: Box; dets: Det[] }[] = []
    for (const rect of tilesOver(area, 640)) {
      try {
        const bitmap = await createImageBitmap(full.frame, rect.x, rect.y, rect.w, rect.h)
        const { result } = await input.detector.detect(bitmap, { frameIndex: -1, t: snapFrame.t })
        tiles.push({
          rect,
          dets: result.detections.map((d) => ({
            ...d,
            box: { x: d.box.x + rect.x, y: d.box.y + rect.y, w: d.box.w, h: d.box.h },
            ...(d.foot ? { foot: { x: d.foot.x + rect.x, y: d.foot.y + rect.y } } : {}),
          })),
        })
      } catch {
        // A close-up is a bonus; the whole frame's detections still stand.
      }
    }
    if (tiles.length) {
      const merged = mergeTiles(dets, tiles).filter(onField)
      if (merged.length > dets.length) {
        notes.push(`Close-ups found ${merged.length - dets.length} more players.`)
      }
      if (merged.length >= dets.length) dets = merged
    }
  }

  const refs = full ? dets.filter((d) => isReferee(full!.img, d.box)) : []
  dets = dets.filter((d) => !refs.includes(d))
  if (refs.length) notes.push(`${refs.length} official${refs.length === 1 ? '' : 's'} left out.`)

  const colorOf = (d: Det): Rgb | null => {
    if (full) return jerseyColor(full.img, d.box)
    const k = snapFrame.detections.indexOf(d)
    return k >= 0 ? (colors[idx]?.[k] ?? null) : null
  }
  const teamsFor = (list: readonly Det[]) => {
    const jersey = list.map(colorOf)
    if (input.colors) {
      const { ours, theirs } = input.colors
      return jersey.map((c) =>
        c == null ? -1 : colorDist(c, ours) <= colorDist(c, theirs) ? 0 : 1,
      )
    }
    return splitTeams(jersey.map((c) => c ?? { r: 128, g: 128, b: 128 }))
  }
  full?.frame.close()

  // The coin toss, a timeout, a dead ball: too few on the field for two teams to line up.
  if (dets.length < 10 && !input.notKick)
    throw new SkipPlay('no play', { snapT, H0, hashRule: rule })
  if (dets.length < 10) {
    throw new NeedsTap('players', `Only ${dets.length} players were found at the snap.`, {
      snapT,
      H0,
      hashRule: rule,
    })
  }
  let teams = teamsFor(dets)
  // Officials and coaches in neither team's colours.
  const odd = full ? wrongShirts(dets.map(colorOf), teams) : []
  if (odd.some(Boolean)) {
    dets = dets.filter((_, i) => !odd[i])
    teams = teamsFor(dets)
  }
  const ball = findSnapSpot(
    dets.map((d, i) => ({
      at: project(H0, footPoint(d)),
      ...(teams[i]! >= 0 ? { team: teams[i]! } : {}),
    })),
  )
  // A kickoff has no line of scrimmage, so it is only asked about when none was found.
  if (ball == null && !input.notKick) {
    const kickEarly = specialTeams(
      dets.map((d) => project(H0, footPoint(d))),
      null,
    )
    if (kickEarly) throw new SkipPlay(kickEarly, { snapT, H0, hashRule: rule })
    // No line and no clear start of a play: players milling about, not a snap.
    if (snapConfidence < SURE_SNAP) throw new SkipPlay('no play', { snapT, H0, hashRule: rule })
  }
  if (ball == null)
    throw new NeedsTap('ball', 'The line of scrimmage could not be found.', {
      snapT,
      H0,
      hashRule: rule,
    })
  const spot = ball.spot
  if (ball.confidence < 0.5) notes.push('Which way the offense went was a close call.')

  // At most eleven a side: anyone past that is the farthest from the ball (an official or
  // someone on the sideline the fit let in).
  const all = dets.map((d, i) => ({ d, at: project(H0, footPoint(d)), team: teams[i]! }))
  const dist = (p: Point) => Math.hypot(p.x - spot.losX, (p.y - spot.ballY) * 0.6)
  const side = (k: number) =>
    all
      .filter((p) => p.team === k)
      .sort((a, b) => dist(a.at) - dist(b.at))
      .slice(0, 11)
  const trimmed = (
    ball.offenseTeam != null ? [...side(0), ...side(1), ...all.filter((p) => p.team < 0)] : all
  ).filter((p) => {
    // Nobody stands well past the ball at the snap: a like shirt on the wrong side isn't a player.
    if (ball.offenseTeam == null || p.team < 0) return true
    const past = spot.direction * (p.at.x - spot.losX) * (p.team === ball.offenseTeam ? 1 : -1)
    return past < 3
  })
  const found = trimmed.map(({ d, at }) => ({ d, at }))
  teams = trimmed.map((p) => p.team)

  // Two lines faced off at the ball, so this is a play from scrimmage. A punt or field goal also
  // starts from scrimmage: a player far behind the center makes it worth a look, never a skip.
  const kickGuess = input.notKick
    ? null
    : puntLook(
        trimmed
          .filter((p) => ball.offenseTeam == null || p.team === ball.offenseTeam)
          .map((p) => p.at),
        spot,
      )
  // Special teams wait for a later version: skipped, with "This is a normal play" to chart it.
  if (kickGuess) throw new SkipPlay(kickGuess, { snapT, H0, spot, hashRule: rule })

  // Offense and defense: by colour when it settled it, else by side of the line.
  const offenseColor = ball.offenseTeam
  const teamOf = (i: number): 'offense' | 'defense' => {
    if (offenseColor != null && teams[i]! >= 0)
      return teams[i] === offenseColor ? 'offense' : 'defense'
    return spot.direction * (found[i]!.at.x - spot.losX) <= 0 ? 'offense' : 'defense'
  }
  const placed = found.map(({ at }, i) => ({ id: `p${i + 1}`, team: teamOf(i), at }))
  // Linemen the detector merged: fill them at their usual splits. Linemen are held to their
  // spots while tracking anyway, since their boxes merge in the pile.
  const offenseNow = placed.filter((p) => p.team === 'offense')
  const fill = missingLinemen(
    offenseNow.map((p) => p.at),
    spot,
  ).slice(0, Math.max(0, 11 - offenseNow.length))
  const positions = positionsFor(
    [...placed, ...fill.map((m, i) => ({ id: `ol${i + 1}`, team: 'offense' as const, at: m.at }))],
    spot,
  )
  const seeds: SeedPlayer[] = placed.map((p) => ({
    id: p.id,
    team: p.team,
    position: positions.get(p.id) ?? (p.team === 'offense' ? 'WR' : 'CB'),
    at: p.at,
  }))
  fill.forEach((m, i) =>
    seeds.push({
      id: `ol${i + 1}`,
      team: 'offense',
      position: positions.get(`ol${i + 1}`) ?? m.pos,
      at: m.at,
    }),
  )
  if (fill.length) notes.push(`${fill.length} offensive linemen filled in at their usual splits.`)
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
  const tracks = track((_f, i) => afterH[i]!, seeds, after, {
    snapT: snapFrame.t,
    modes: LINEMEN_ON_TEMPLATE,
  })
  // Two receivers who crossed can come out of the tracker swapped: the chart reads the untangled
  // paths. The raw tracks are kept as they are.
  const untangled = untangle(tracks)
  if (untangled.swaps.length)
    notes.push(
      `${untangled.swaps.length} crossing${untangled.swaps.length === 1 ? '' : 's'} where two players' dots had swapped, fixed for the chart.`,
    )
  const chart = autoChart(untangled.tracks, spot)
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
    hashRule: rule,
    snapConfidence,
    kickGuess,
    yardFrom,
  }
}
