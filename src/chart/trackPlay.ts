/**
 * Chart a play from its clip (#97, phase 2): the glue between the chart page and `vision/`.
 *
 *   calibrate (vision/calibrate) → tap the ball → seed the 22 from the clip's formation
 *   (vision/seed) → detect players frame by frame from the snap (vision/decode + detector)
 *   → track them (vision/track) → a play and look with per-waypoint confidence
 *   (vision/toSource) → the editor.
 *
 * Everything here is pure apart from `detectFrames`, which takes the sampler and detector as
 * arguments so it runs in tests without a model or a video decoder.
 */
import type { FilmSide } from '../data/database.types'
import type { LookPlayer, LookSource, PlaySide, PlaySource } from '../play/sourceTypes'
import type { Point } from '../vision/calibrate'
import type { FrameDetections as DetectorFrame } from '../vision/detection'
import type { FieldMarker } from '../vision/FieldMarkersOverlay'
import { seedPlayers, type SnapSpot } from '../vision/seed'
import type { FrameDetections, SeedPlayer, TrackResult } from '../vision/track'
import type { ChartStart } from './chartStart'

/** The team the coach charts: our defense on a defense clip, else our offense. */
export function chartedSide(side: FilmSide | null): PlaySide {
  return side === 'defense' ? 'defense' : 'offense'
}

function asLook(source: PlaySource, id: string): LookSource {
  return {
    id,
    name: source.name,
    side: source.side,
    players: source.players.map((p): LookPlayer => ({
      slot: p.slot,
      position: p.position,
      ...(p.jersey != null ? { jersey: p.jersey } : {}),
      align: p.align,
      legs: [],
    })),
  }
}

/** The offense and defense to seed from: the chart's starting play and its look. */
export function seedLooks(start: Pick<ChartStart, 'source' | 'look'>): {
  offense: LookSource
  defense: LookSource
} {
  const ours = asLook(start.source, 'chart-ours')
  const theirs: LookSource = { ...start.look, players: start.look.players.map((p) => ({ ...p })) }
  return ours.side === 'offense'
    ? { offense: ours, defense: theirs }
    : { offense: theirs, defense: ours }
}

/** The snap spot from where the coach tapped the ball and which way the offense goes. */
export function snapFromBall(ball: Point, direction: 1 | -1): SnapSpot {
  return { losX: ball.x, ballY: ball.y, direction }
}

/** The 22 at the snap for this clip, from its starting play and where the ball is. */
export function seedsForClip(
  start: Pick<ChartStart, 'source' | 'look'>,
  snap: SnapSpot,
): SeedPlayer[] {
  const { offense, defense } = seedLooks(start)
  return seedPlayers(offense, defense, snap)
}

export function seedMarkers(seeds: readonly SeedPlayer[]): FieldMarker[] {
  return seeds.map((s) => ({ id: s.id, at: s.at, label: s.position, tone: s.team }))
}

/** Where each tracked player is at clip time `t`, interpolated between samples. */
export function trackMarkers(result: TrackResult, t: number): FieldMarker[] {
  const out: FieldMarker[] = []
  for (const p of result.players) {
    const pts = p.points
    if (pts.length === 0) continue
    let i = 0
    while (i < pts.length - 1 && pts[i + 1]!.t <= t) i++
    const a = pts[i]!
    const b = pts[Math.min(i + 1, pts.length - 1)]!
    const k = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0
    out.push({
      id: p.id,
      at: { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k },
      label: p.position,
      tone: p.team,
      faint: a.state === 'lost',
    })
  }
  return out
}

/** Detector output → tracker input. The shapes match (#101/#102); this only narrows it. */
export function toTrackerFrame(frame: DetectorFrame): FrameDetections {
  return { t: frame.t, detections: frame.detections }
}

export interface SampledLike {
  index: number
  t: number
  frame: { close(): void }
}

export interface DetectorLike<F> {
  detect(frame: F, at: { frameIndex: number; t: number }): Promise<{ result: DetectorFrame }>
}

/**
 * Detect players in every sampled frame from just before the snap to the end of the clip.
 * Frames before the snap are closed unread. `onProgress` gets the clip time reached.
 */
export async function detectFrames<F extends { close(): void }>(input: {
  frames: AsyncIterable<SampledLike & { frame: F }>
  detector: DetectorLike<F>
  snapT: number
  signal?: AbortSignal
  onProgress?: (t: number) => void
}): Promise<FrameDetections[]> {
  const out: FrameDetections[] = []
  // One sample interval of slack, so the frame nearest the snap is kept.
  const from = input.snapT - 0.11
  for await (const sampled of input.frames) {
    if (input.signal?.aborted) {
      sampled.frame.close()
      throw new DOMException('Tracking was cancelled.', 'AbortError')
    }
    if (sampled.t < from) {
      sampled.frame.close()
      continue
    }
    const { result } = await input.detector.detect(sampled.frame, {
      frameIndex: sampled.index,
      t: sampled.t,
    })
    out.push(toTrackerFrame(result))
    input.onProgress?.(sampled.t)
  }
  return out
}
