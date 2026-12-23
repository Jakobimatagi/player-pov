/**
 * The frame packet for one play: the images a model will see and the code's own findings, as
 * data. Nothing here calls a model; `aiPass.ts` defines what is sent and what comes back.
 *
 * - Wide frames at fixed times from the snap (`PACKET_OFFSETS`), at most `MAX_WIDE_WIDTH` px wide.
 * - One full-size crop around the line of scrimmage at the snap, when the ball was found.
 * - Times outside the clip are left out and listed; a frame is never repeated to fill a gap.
 *
 * The time selection and crop maths are pure (and tested); `buildPlayPacket` reads the clip with
 * `sampleFrames`, in the browser.
 */
import { z } from 'zod'
import { invert, project, type Mat3, type Point } from '../vision/calibrate'
import type { SampledFrame } from '../vision/decode'
import type { SnapSpot } from '../vision/seed'
import type { AutoChart } from '../vision/autoChart'
import type { HashRule } from '../field/fieldConfig'

/** Seconds from the snap of the wide frames. */
export const PACKET_OFFSETS = [-1, 0, 0.5, 1, 1.5, 2.5, 4] as const
export const MAX_WIDE_WIDTH = 1280
export const JPEG_QUALITY = 0.85
/** A sampled frame within this many seconds of a wanted time stands for it. */
export const FRAME_MATCH_SECONDS = 0.06

export interface PacketTime {
  /** Seconds from the snap. */
  offset: number
  /** Clip seconds. */
  t: number
}

/** The wide frames to take, and the ones that fall outside the clip. */
export function packetTimes(
  snapT: number,
  duration: number,
  offsets: readonly number[] = PACKET_OFFSETS,
): { take: PacketTime[]; outside: PacketTime[] } {
  const take: PacketTime[] = []
  const outside: PacketTime[] = []
  for (const offset of offsets) {
    const t = Math.round((snapT + offset) * 1000) / 1000
    ;(t >= 0 && t <= duration ? take : outside).push({ offset, t })
  }
  return { take, outside }
}

/** Size to draw a frame at: its own, or `maxWidth` wide with the same shape. */
export function scaledSize(
  width: number,
  height: number,
  maxWidth = MAX_WIDE_WIDTH,
): { width: number; height: number } {
  if (width <= maxWidth) return { width, height }
  const s = maxWidth / width
  return { width: maxWidth, height: Math.round(height * s) }
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Full-size pixels around the line of scrimmage at the snap: 4 yards either side of the line and
 * 9 across from the ball, with room above for players standing up from their feet. Null when the
 * area falls off the frame or is degenerate.
 */
export function lineCropRect(H0: Mat3, spot: SnapSpot, width: number, height: number): Rect | null {
  let G: Mat3
  try {
    G = invert(H0)
  } catch {
    return null
  }
  const corners: Point[] = [
    { x: spot.losX - 4, y: spot.ballY - 9 },
    { x: spot.losX + 4, y: spot.ballY - 9 },
    { x: spot.losX - 4, y: spot.ballY + 9 },
    { x: spot.losX + 4, y: spot.ballY + 9 },
  ].map((p) => project(G, p))
  if (corners.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null
  const yFeet0 = Math.min(...corners.map((p) => p.y))
  const yFeet1 = Math.max(...corners.map((p) => p.y))
  const x0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.x))))
  const x1 = Math.min(width, Math.ceil(Math.max(...corners.map((p) => p.x))))
  const y0 = Math.max(0, Math.floor(yFeet0 - (yFeet1 - yFeet0) * 0.8 - 20))
  const y1 = Math.min(height, Math.ceil(yFeet1 + 4))
  if (x1 - x0 < 32 || y1 - y0 < 32) return null
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/**
 * The wanted time a sampled frame at `t` stands for: the first not yet taken within
 * `FRAME_MATCH_SECONDS`. Null when it stands for none, so no frame is used twice.
 */
export function pickTime(
  take: readonly PacketTime[],
  taken: ReadonlySet<number>,
  t: number,
): PacketTime | null {
  return take.find((w) => !taken.has(w.offset) && Math.abs(w.t - t) <= FRAME_MATCH_SECONDS) ?? null
}

// ---------------------------------------------------------------------------------------------
// The packet.
// ---------------------------------------------------------------------------------------------

export const PacketStatusSchema = z.enum(['charted', 'needs tap', 'skipped'])

export const PacketPlayerSchema = z.object({
  id: z.string(),
  team: z.enum(['offense', 'defense']),
  position: z.string(),
  /** Field yards (the yard line may be off by a whole number of 5-yard steps). */
  x: z.number(),
  y: z.number(),
})

/** What the code found, as data: null where it doesn't know. */
export const PacketFindingsSchema = z.object({
  status: PacketStatusSchema,
  /** The step that stopped the run, or the kind of kick it was skipped as. */
  stoppedAt: z.string().nullable(),
  skippedAs: z.string().nullable(),
  snapT: z.number(),
  hashRule: z.enum(['NFHS', 'NCAA', 'NFL']).nullable(),
  lineOfScrimmage: z.number().nullable(),
  ballY: z.number().nullable(),
  direction: z.union([z.literal(1), z.literal(-1)]).nullable(),
  players: z.array(PacketPlayerSchema).nullable(),
  formation: z.string().nullable(),
  personnel: z.string().nullable(),
  playType: z.string().nullable(),
  playTypeConfidence: z.number().min(0).max(1).nullable(),
  notes: z.array(z.string()),
})
export type PacketFindings = z.infer<typeof PacketFindingsSchema>

export const PacketImageMetaSchema = z.object({
  kind: z.enum(['wide', 'line']),
  /** Seconds from the snap. */
  offset: z.number(),
  /** Clip seconds. */
  t: z.number(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  mediaType: z.literal('image/jpeg'),
  bytes: z.number().int().nonnegative(),
})
export type PacketImageMeta = z.infer<typeof PacketImageMetaSchema>

/** The packet without its pictures: what a manifest or a request body describes. */
export const PacketMetaSchema = z.object({
  images: z.array(PacketImageMetaSchema),
  /** Wanted times outside the clip (or with no frame near them), seconds from the snap. */
  missing: z.array(z.number()),
  findings: PacketFindingsSchema,
})
export type PacketMeta = z.infer<typeof PacketMetaSchema>

export interface PacketImage extends PacketImageMeta {
  blob: Blob
}

export interface PlayPacket {
  images: PacketImage[]
  missing: number[]
  findings: PacketFindings
}

export function packetMeta(p: PlayPacket): PacketMeta {
  return {
    images: p.images.map((i) => ({
      kind: i.kind,
      offset: i.offset,
      t: i.t,
      width: i.width,
      height: i.height,
      mediaType: i.mediaType,
      bytes: i.bytes,
    })),
    missing: p.missing,
    findings: p.findings,
  }
}

/** Total size of a packet's pictures, bytes. */
export function packetBytes(p: Pick<PlayPacket, 'images'>): number {
  return p.images.reduce((s, i) => s + i.bytes, 0)
}

/** The code's findings from a finished run, or from what is known when it stopped. */
export function findingsFrom(input: {
  status: PacketFindings['status']
  snapT: number
  stoppedAt?: string | null
  skippedAs?: string | null
  hashRule?: HashRule | null
  spot?: SnapSpot | null
  seeds?: readonly { id: string; team: 'offense' | 'defense'; position: string; at: Point }[] | null
  chart?: AutoChart | null
  notes?: readonly string[]
}): PacketFindings {
  const round = (v: number) => Math.round(v * 100) / 100
  return {
    status: input.status,
    stoppedAt: input.stoppedAt ?? null,
    skippedAs: input.skippedAs ?? null,
    snapT: input.snapT,
    hashRule: input.hashRule ?? null,
    lineOfScrimmage: input.spot ? round(input.spot.losX) : null,
    ballY: input.spot ? round(input.spot.ballY) : null,
    direction: input.spot?.direction ?? null,
    players: input.seeds
      ? input.seeds.map((s) => ({
          id: s.id,
          team: s.team,
          position: s.position,
          x: round(s.at.x),
          y: round(s.at.y),
        }))
      : null,
    formation: input.chart?.formation ?? null,
    personnel: input.chart?.personnel ?? null,
    playType: input.chart?.playType ?? null,
    playTypeConfidence: input.chart ? round(input.chart.playTypeConfidence) : null,
    notes: [...(input.notes ?? [])],
  }
}

// ---------------------------------------------------------------------------------------------
// Reading the clip (browser).
// ---------------------------------------------------------------------------------------------

async function jpeg(
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): Promise<Blob> {
  const canvas = new OffscreenCanvas(dw, dh)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No canvas to draw the frame on.')
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh)
  return canvas.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY })
}

/**
 * Read one clip and build its packet. `frames` is the clip read from the start (`sampleFrames`);
 * every frame it yields is closed here. `H0` and `spot` give the line crop; without them it is
 * left out.
 */
export async function buildPlayPacket(input: {
  frames: AsyncIterable<SampledFrame>
  duration: number
  findings: PacketFindings
  H0?: Mat3 | null
  spot?: SnapSpot | null
}): Promise<PlayPacket> {
  const { take, outside } = packetTimes(input.findings.snapT, input.duration)
  const last = Math.max(...take.map((w) => w.t), -Infinity)
  const images: PacketImage[] = []
  const done = new Set<number>()

  for await (const f of input.frames) {
    try {
      const w = pickTime(take, done, f.t)
      if (w) {
        done.add(w.offset)
        const size = scaledSize(f.width, f.height)
        const blob = await jpeg(f.frame, 0, 0, f.width, f.height, size.width, size.height)
        images.push({
          kind: 'wide',
          offset: w.offset,
          t: f.t,
          width: size.width,
          height: size.height,
          mediaType: 'image/jpeg',
          bytes: blob.size,
          blob,
        })
        if (w.offset === 0 && input.H0 && input.spot) {
          const r = lineCropRect(input.H0, input.spot, f.width, f.height)
          if (r) {
            const crop = await jpeg(f.frame, r.x, r.y, r.w, r.h, r.w, r.h)
            images.push({
              kind: 'line',
              offset: 0,
              t: f.t,
              width: r.w,
              height: r.h,
              mediaType: 'image/jpeg',
              bytes: crop.size,
              blob: crop,
            })
          }
        }
      }
    } finally {
      f.frame.close()
    }
    if (f.t > last + FRAME_MATCH_SECONDS) break
  }
  const missing = [
    ...outside.map((o) => o.offset),
    ...take.filter((w) => !done.has(w.offset)).map((w) => w.offset),
  ].sort((a, b) => a - b)
  images.sort((a, b) => a.offset - b.offset || (a.kind === 'wide' ? -1 : 1))
  return { images, missing, findings: input.findings }
}
