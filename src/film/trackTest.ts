/**
 * The one-week tracking test on a play cut from a whole game (/chart/cut): pure helpers.
 *
 * The page cuts a play, the coach taps the field at the snap, and every frame is then
 * (a) re-fitted to the field with `FieldFollower` and (b) run through the player detector. The
 * players found at the snap become the dots, and the tracker follows them twice: with the
 * per-frame field fit, and with the snap frame's fit alone (what the app did before). The coach
 * drags any dot that drifted off its player and marks frames where the drawn lines leave the
 * paint. `playResult` boils it all down to numbers for the go or no-go call.
 */
import { FIELD_LENGTH, FIELD_WIDTH } from '../play/coords'
import { multiply, project, type Mat3, type Point } from '../vision/calibrate'
import type { FieldFit } from '../vision/fieldFollow'
import { footPoint, type FrameDetections, type SeedPlayer, type TrackResult } from '../vision/track'

/** Image → field for full-size pixels, from a fit made on a copy scaled by `s` (0–1]. */
export function fullSizeH(scaledH: Mat3, s: number): Mat3 {
  const S: Mat3 = [s, 0, 0, 0, s, 0, 0, 0, 1]
  const out = multiply(scaledH, S)
  const k = Math.abs(out[8]) > 1e-12 ? out[8] : 1
  return out.map((v) => v / k) as Mat3
}

/** The same homography for pixels of a copy scaled by `s`. */
export function scaledH(fullH: Mat3, s: number): Mat3 {
  return fullSizeH(fullH, 1 / s)
}

export interface Rgb {
  r: number
  g: number
  b: number
}

/** Two groups by colour (k-means, k = 2, deterministic start). Returns 0 or 1 per colour. */
export function splitTeams(colors: readonly Rgb[]): number[] {
  if (colors.length < 2) return colors.map(() => 0)
  const lum = (c: Rgb) => c.r * 0.3 + c.g * 0.59 + c.b * 0.11
  const sorted = [...colors].sort((a, b) => lum(a) - lum(b))
  let c0 = sorted[0]!
  let c1 = sorted[sorted.length - 1]!
  let labels = colors.map(() => 0)
  const d = (a: Rgb, b: Rgb) => (a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2
  for (let it = 0; it < 10; it++) {
    labels = colors.map((c) => (d(c, c0) <= d(c, c1) ? 0 : 1))
    const mean = (k: number): Rgb | null => {
      const g = colors.filter((_, i) => labels[i] === k)
      if (g.length === 0) return null
      return {
        r: g.reduce((s, c) => s + c.r, 0) / g.length,
        g: g.reduce((s, c) => s + c.g, 0) / g.length,
        b: g.reduce((s, c) => s + c.b, 0) / g.length,
      }
    }
    c0 = mean(0) ?? c0
    c1 = mean(1) ?? c1
  }
  return labels
}

/**
 * Dots for everyone the detector found at the snap, on the field, best first, at most `max`.
 * `colorAt` gives each detection's jersey colour (upper body) so the two teams can be told apart.
 */
export function seedsFromSnap(
  H: Mat3,
  frame: FrameDetections,
  colorAt: (box: { x: number; y: number; w: number; h: number }) => Rgb | null,
  max = 24,
): SeedPlayer[] {
  const found = frame.detections
    .filter((d) => d.score >= 0.3)
    .map((d) => ({ d, at: project(H, footPoint(d)) }))
    .filter(
      ({ at }) =>
        Number.isFinite(at.x) &&
        Number.isFinite(at.y) &&
        at.x > -2 &&
        at.x < FIELD_LENGTH + 2 &&
        at.y > -2 &&
        at.y < FIELD_WIDTH + 2,
    )
    .sort((a, b) => b.d.score - a.d.score)
    .slice(0, max)
  const colors = found.map(({ d }) => colorAt(d.box) ?? { r: 128, g: 128, b: 128 })
  const teams = splitTeams(colors)
  return found.map(({ at }, i) => ({
    id: `p${i + 1}`,
    team: teams[i] === 0 ? 'offense' : 'defense',
    // The tracker only uses position to pick linemen; everyone is tracked here.
    position: 'WR',
    at,
  }))
}

/** Mean colour of the upper-middle part of a box (the jersey), from RGBA pixels. */
export function jerseyColor(
  img: { width: number; height: number; data: ArrayLike<number> },
  box: { x: number; y: number; w: number; h: number },
): Rgb | null {
  const x0 = Math.max(0, Math.round(box.x + box.w * 0.25))
  const x1 = Math.min(img.width - 1, Math.round(box.x + box.w * 0.75))
  const y0 = Math.max(0, Math.round(box.y + box.h * 0.2))
  const y1 = Math.min(img.height - 1, Math.round(box.y + box.h * 0.5))
  let r = 0
  let g = 0
  let b = 0
  let n = 0
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * img.width + x) * 4
      r += img.data[i]!
      g += img.data[i + 1]!
      b += img.data[i + 2]!
      n++
    }
  }
  return n ? { r: r / n, g: g / n, b: b / n } : null
}

export interface Fix {
  id: string
  /** Seconds into the clip. */
  t: number
  /** How far the coach moved the dot, yards. */
  yards: number
}

export interface PlayResult {
  /** Seconds in the game video. */
  play: { start: number; end: number }
  snapT: number
  seconds: number
  frames: number
  fieldFit: {
    /** Frames where enough paint was found. */
    ok: number
    medianRmsPx: number | null
    p90RmsPx: number | null
    /** Frames the coach marked as lines off the paint. */
    markedOff: number
    /** Milliseconds per frame for the fit. */
    msPerFrame: number
  }
  players: {
    seeded: number
    /** Never dragged by the coach. */
    held: number
    fixes: number
    /** Share of frames each run had a detection matched to the player, averaged. */
    detectedShare: { perFrame: number; snapOnly: number }
    /** Players never lost by each run (tracker's own view). */
    neverLost: { perFrame: number; snapOnly: number }
  }
  fixList: Fix[]
}

function quantile(values: readonly number[], q: number): number | null {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (v.length === 0) return null
  return Math.round(v[Math.min(v.length - 1, Math.floor(q * v.length))]! * 100) / 100
}

function share(result: TrackResult) {
  const players = result.players
  if (players.length === 0) return { detected: 0, neverLost: 0 }
  const detected =
    players.reduce((sum, p) => {
      const n = p.points.length || 1
      return sum + p.points.filter((x) => x.state === 'detected').length / n
    }, 0) / players.length
  const neverLost = players.filter((p) => p.lost.length === 0).length
  return { detected: Math.round(detected * 100) / 100, neverLost }
}

export function playResult(input: {
  play: { start: number; end: number }
  snapT: number
  fits: readonly FieldFit[]
  fitMs: number
  perFrame: TrackResult
  snapOnly: TrackResult
  fixes: readonly Fix[]
  markedOff: number
}): PlayResult {
  const { fits, perFrame, snapOnly, fixes } = input
  const fixed = new Set(fixes.map((f) => f.id))
  const a = share(perFrame)
  const b = share(snapOnly)
  const pts = perFrame.players[0]?.points ?? []
  return {
    play: input.play,
    snapT: input.snapT,
    seconds: pts.length > 1 ? Math.round((pts.at(-1)!.t - pts[0]!.t) * 100) / 100 : 0,
    frames: fits.length,
    fieldFit: {
      ok: fits.filter((f) => f.ok).length,
      medianRmsPx: quantile(
        fits.map((f) => f.rmsPx),
        0.5,
      ),
      p90RmsPx: quantile(
        fits.map((f) => f.rmsPx),
        0.9,
      ),
      markedOff: input.markedOff,
      msPerFrame: fits.length ? Math.round(input.fitMs / fits.length) : 0,
    },
    players: {
      seeded: perFrame.players.length,
      held: perFrame.players.filter((p) => !fixed.has(p.id)).length,
      fixes: fixes.length,
      detectedShare: { perFrame: a.detected, snapOnly: b.detected },
      neverLost: { perFrame: a.neverLost, snapOnly: b.neverLost },
    },
    fixList: fixes.map((f) => ({
      ...f,
      t: Math.round(f.t * 100) / 100,
      yards: Math.round(f.yards * 10) / 10,
    })),
  }
}

/** The homography for clip time t: the fit of the nearest frame at or before it. */
export function homographyAt(
  times: readonly number[],
  Hs: readonly Mat3[],
  t: number,
): Mat3 | null {
  if (Hs.length === 0) return null
  let i = 0
  while (i < times.length - 1 && times[i + 1]! <= t + 1e-6) i++
  return Hs[i] ?? null
}

export type { Point }
