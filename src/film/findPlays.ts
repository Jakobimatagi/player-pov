/**
 * Find the plays in a whole-game video, so the coach only checks and nudges.
 *
 * `scanMotion` decodes the video in the browser (WebCodecs) at a few frames a second and shrinks
 * each frame to an 80×45 grey thumbnail. For each thumbnail it measures two things against the
 * one before:
 * - `camera`: how far the whole picture slid (the camera panning or tilting), in thumbnail
 *   pixels, from the shift that best lines the two up;
 * - `residual`: how much still changed after lining them up (players moving).
 * It reads the file in pieces, so a 2 GB game is fine.
 *
 * `segmentPlays` turns those signals into plays, the way a coach scrubs film:
 * - Hard cuts. Film recorded play by play (the camera stops between plays) jumps at every new
 *   recording. When most stretches between jumps are play-length, each stretch is a play.
 * - Continuous film. A play is a burst: players set and still, then everyone moves at once and
 *   the camera pans to follow, then it settles and the camera reframes for the next snap.
 *   Activity (player motion plus camera motion, smoothed) is split into busy and quiet by
 *   Otsu's threshold; each busy run is a play. Its start is pulled back to the stillest moment
 *   just before it (the set), less a second; its end gets a second and a half after the motion
 *   settles.
 *
 * Both are guesses tuned on synthetic signals; the coach fixes the rest on the same screen, and
 * `marksFile` saves the corrected marks with the signals so the finder can be tuned on real film.
 */
import { shownAt, type VideoIndex } from './mp4Cut'

export interface MotionSample {
  /** Seconds, as the video element shows time. */
  t: number
  /** Mean absolute change from the previous thumbnail, 0–255, before lining up. */
  diff: number
  /** How far the picture slid since the previous thumbnail, thumbnail pixels (80 wide). */
  camera: number
  /** Mean absolute change left after lining the two up, 0–255. */
  residual: number
  /** Horizontal part of the slide, signed (+ the picture moved right), thumbnail pixels. */
  panX?: number
}

export interface PlayRange {
  start: number
  end: number
}

export interface SegmentOptions {
  /** Change that counts as a hard cut, at least. Default 38. */
  cutDiff?: number
  /** Shortest play, seconds. Default 2.5. */
  minPlay?: number
  /** Longest stretch between cuts still read as one play. Default 30. */
  maxPlay?: number
  /** Gap that splits two busy runs, seconds. Default 3. */
  mergeGap?: number
  /** How far back to look for the set before the burst, seconds. Default 3. */
  setWindow?: number
  /** Seconds kept before the set. Default 1. */
  padBefore?: number
  /** Seconds kept after the motion settles. Default 1.5. */
  padAfter?: number
  /** Earliest a camera swinging back can end a play, seconds after it starts. Default 3. */
  reverseAfter?: number
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const s = [...values].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]!
}

/** Threshold between two groups of values (Otsu), on a 64-bin histogram. */
function otsu(values: readonly number[]): number {
  let lo = Infinity
  let hi = -Infinity
  for (const v of values) {
    lo = Math.min(lo, v)
    hi = Math.max(hi, v)
  }
  if (!(hi > lo)) return hi
  const bins = 64
  const hist = new Array<number>(bins).fill(0)
  for (const v of values) hist[Math.min(bins - 1, Math.floor(((v - lo) / (hi - lo)) * bins))]!++
  let total = 0
  let sum = 0
  hist.forEach((h, i) => {
    total += h
    sum += h * i
  })
  let wB = 0
  let sumB = 0
  let best = 0
  let bestI = 0
  for (let i = 0; i < bins; i++) {
    wB += hist[i]!
    if (wB === 0) continue
    const wF = total - wB
    if (wF === 0) break
    sumB += hist[i]! * i
    const mB = sumB / wB
    const mF = (sum - sumB) / wF
    const between = wB * wF * (mB - mF) ** 2
    if (between > best) {
      best = between
      bestI = i
    }
  }
  return lo + ((bestI + 1) / bins) * (hi - lo)
}

/** Player motion plus camera motion, each scaled by its typical size so neither swamps. */
export function activity(samples: readonly MotionSample[], cutAt: number): number[] {
  const res = median(samples.map((s) => s.residual)) || 1
  const cam = Math.max(0.25, median(samples.map((s) => s.camera)))
  return samples.map((s) => (s.diff >= cutAt ? 0 : s.residual / res + (0.6 * s.camera) / cam))
}

/** Plays from the motion signals. Pure. */
export function segmentPlays(
  samples: readonly MotionSample[],
  duration: number,
  options: SegmentOptions = {},
): PlayRange[] {
  const o = {
    cutDiff: 38,
    minPlay: 2.5,
    maxPlay: 30,
    mergeGap: 3,
    setWindow: 3,
    padBefore: 1,
    padAfter: 1.5,
    reverseAfter: 3,
    ...options,
  }
  if (samples.length < 4) return []
  const diffs = samples.map((s) => s.diff)
  const cutAt = Math.max(o.cutDiff, median(diffs) * 6)

  // Hard cuts split the video into stretches.
  const bounds = [0]
  for (const s of samples) if (s.diff >= cutAt) bounds.push(s.t)
  bounds.push(duration)
  const stretches: PlayRange[] = []
  for (let i = 0; i + 1 < bounds.length; i++) {
    if (bounds[i + 1]! - bounds[i]! > 0.4)
      stretches.push({ start: bounds[i]!, end: bounds[i + 1]! })
  }
  const playLength = stretches.filter((s) => {
    const len = s.end - s.start
    return len >= o.minPlay && len <= o.maxPlay
  })
  if (stretches.length >= 6 && playLength.length >= 0.6 * stretches.length) {
    // Recorded play by play: every play-length stretch is a play.
    return playLength
  }

  // Continuous film: smoothed activity, split by Otsu.
  const step = (samples[samples.length - 1]!.t - samples[0]!.t) / (samples.length - 1) || 0.5
  const raw = activity(samples, cutAt)
  const win = Math.max(1, Math.round(0.75 / step))
  const act = raw.map((_, i) => median(raw.slice(Math.max(0, i - win), i + win + 1)))
  const sorted = [...act].sort((a, b) => a - b)
  const core = sorted.slice(Math.floor(sorted.length * 0.05), Math.ceil(sorted.length * 0.95))
  const thr = otsu(core.length ? core : sorted)

  const runs: PlayRange[] = []
  let runStart: number | null = null
  samples.forEach((s, i) => {
    const on = act[i]! > thr
    if (on && runStart == null) runStart = s.t
    if (!on && runStart != null) {
      runs.push({ start: runStart, end: s.t })
      runStart = null
    }
  })
  if (runStart != null) runs.push({ start: runStart, end: duration })

  const merged: PlayRange[] = []
  for (const r of runs) {
    const last = merged[merged.length - 1]
    const crossesCut = last && bounds.some((b) => b > last.end && b < r.start)
    if (last && r.start - last.end <= o.mergeGap && !crossesCut) last.end = r.end
    else merged.push({ ...r })
  }

  // Player motion alone, for the end of a play: after the whistle the camera often swings back
  // to reframe while the players only walk, so camera motion there isn't the play.
  const resMed = median(samples.map((s) => s.residual)) || 1
  const rawRes = samples.map((s) => (s.diff >= cutAt ? 0 : s.residual / resMed))
  const actRes = rawRes.map((_, i) => median(rawRes.slice(Math.max(0, i - win), i + win + 1)))
  const resSorted = [...actRes].sort((a, b) => a - b)
  const resThr = otsu(
    resSorted.slice(Math.floor(resSorted.length * 0.05), Math.ceil(resSorted.length * 0.95)),
  )

  return merged
    .map((r) => {
      // Trim the end back to the last moment the players were still moving hard.
      let lastBusy = -Infinity
      samples.forEach((s, i) => {
        if (s.t >= r.start && s.t <= r.end && actRes[i]! > resThr) lastBusy = s.t
      })
      let end = Number.isFinite(lastBusy) && lastBusy > r.start ? lastBusy : r.end
      // The camera swinging back the other way (to reframe for the next snap) ends the play too:
      // find the play's main pan direction over its first seconds, then the first second-long
      // stretch that pans the other way.
      const inRun = samples.filter((s) => s.t >= r.start && s.t <= end)
      const early = inRun.filter((s) => s.t <= r.start + o.reverseAfter + 2)
      const dir = Math.sign(early.reduce((sum, s) => sum + (s.panX ?? 0), 0))
      if (dir !== 0) {
        const n = Math.max(2, Math.round(1 / step))
        for (let i = 0; i + n <= inRun.length; i++) {
          if (inRun[i]!.t < r.start + o.reverseAfter) continue
          const back = inRun.slice(i, i + n).every((s) => Math.sign(s.panX ?? 0) === -dir)
          if (back) {
            end = Math.min(end, inRun[i]!.t)
            break
          }
        }
      }
      return { start: r.start, end }
    })
    .filter((r) => r.end - r.start >= o.minPlay)
    .map((r) => {
      const before = Math.max(0, ...bounds.filter((b) => b <= r.start))
      const after = Math.min(duration, ...bounds.filter((b) => b >= r.end))
      // The set: the stillest moment in the few seconds before the burst.
      let set = r.start
      let still = Infinity
      samples.forEach((s, i) => {
        if (s.t >= r.start - o.setWindow && s.t <= r.start && s.t >= before && act[i]! <= still) {
          still = act[i]!
          set = s.t
        }
      })
      return {
        start: Math.max(before, set - o.padBefore),
        end: Math.min(after, r.end + o.padAfter),
      }
    })
}

// ---------------------------------------------------------------------------------------------
// Thumbnail maths (pure, tested).
// ---------------------------------------------------------------------------------------------

export const THUMB_W = 80
export const THUMB_H = 45

/** Grey levels from RGBA. */
export function toGrey(rgba: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(rgba.length / 4)
  for (let i = 0; i < out.length; i++) {
    out[i] = (rgba[i * 4]! * 77 + rgba[i * 4 + 1]! * 150 + rgba[i * 4 + 2]! * 29) >> 8
  }
  return out
}

/**
 * Compare two grey thumbnails: the plain difference, the shift that lines them up best within
 * ±5 × ±3 pixels (its length is `camera`), and the difference left after that shift.
 */
export function compareThumbs(
  prev: Uint8Array,
  cur: Uint8Array,
  w = THUMB_W,
  h = THUMB_H,
): { diff: number; camera: number; residual: number; panX: number } {
  const meanAbs = (dx: number, dy: number) => {
    let sum = 0
    let n = 0
    // A border as wide as the largest shift, so every shift compares the same middle area.
    for (let y = 3; y < h - 3; y++) {
      for (let x = 5; x < w - 5; x++) {
        sum += Math.abs(cur[y * w + x]! - prev[(y + dy) * w + (x + dx)]!)
        n++
      }
    }
    return sum / n
  }
  const diff = meanAbs(0, 0)
  let best = diff
  let bx = 0
  let by = 0
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -5; dx <= 5; dx++) {
      if (dx === 0 && dy === 0) continue
      const v = meanAbs(dx, dy)
      if (v < best - 0.05) {
        best = v
        bx = dx
        by = dy
      }
    }
  }
  return { diff, camera: Math.hypot(bx, by), residual: best, panX: bx }
}

// ---------------------------------------------------------------------------------------------
// Browser: decode and measure.
// ---------------------------------------------------------------------------------------------

/** The codec setup bytes (avcC / hvcC / vpcC / av1C payload) inside the copied stsd box. */
export function decoderDescription(stsd: Uint8Array): Uint8Array | undefined {
  for (const type of ['avcC', 'hvcC', 'vpcC', 'av1C']) {
    const t = new TextEncoder().encode(type)
    for (let i = 4; i + 4 <= stsd.length; i++) {
      if (
        stsd[i] === t[0] &&
        stsd[i + 1] === t[1] &&
        stsd[i + 2] === t[2] &&
        stsd[i + 3] === t[3]
      ) {
        const size = new DataView(stsd.buffer, stsd.byteOffset + i - 4, 4).getUint32(0)
        return stsd.slice(i + 4, i - 4 + size)
      }
    }
  }
  return undefined
}

export interface ScanOptions {
  /** Thumbnails per second. Default 3. */
  fps?: number
  signal?: AbortSignal
  onProgress?: (fraction: number) => void
}

/** Decode the video at about `fps` and measure motion. Browser only. */
export async function scanMotion(
  file: Blob,
  index: VideoIndex,
  options: ScanOptions = {},
): Promise<MotionSample[]> {
  const fps = options.fps ?? 3
  if (typeof VideoDecoder === 'undefined') {
    throw new Error('This browser can’t decode video here. Use Chrome, or mark plays by hand.')
  }
  const description = decoderDescription(index.stsd)
  const config: VideoDecoderConfig = {
    codec: index.codec.startsWith('vp08') ? 'vp8' : index.codec,
    codedWidth: index.width,
    codedHeight: index.height,
    ...(description ? { description } : {}),
    hardwareAcceleration: 'prefer-hardware',
  }
  const support = await VideoDecoder.isConfigSupported(config)
  if (!support.supported) throw new Error(`This browser can’t decode ${index.codec} video.`)

  const samples = index.samples
  const keys = samples.filter((s) => s.sync)
  // Keyframes alone are enough when they come at least as often as the scan rate.
  const keysOnly = keys.length > 1 && index.duration / keys.length <= 1 / fps + 1e-6
  const feed = keysOnly ? keys : samples

  const canvas = new OffscreenCanvas(THUMB_W, THUMB_H)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('No 2D canvas available.')
  const out: MotionSample[] = []
  let prev: Uint8Array | null = null
  let nextT = -Infinity
  let failure: Error | null = null

  const decoder = new VideoDecoder({
    output: (frame) => {
      const t = frame.timestamp / 1e6
      if (keysOnly || t + 0.02 >= nextT) {
        nextT = t + 1 / fps
        ctx.drawImage(frame, 0, 0, THUMB_W, THUMB_H)
        const grey = toGrey(ctx.getImageData(0, 0, THUMB_W, THUMB_H).data)
        const m = prev ? compareThumbs(prev, grey) : { diff: 0, camera: 0, residual: 0, panX: 0 }
        prev = grey
        out.push({ t, ...m })
      }
      frame.close()
    },
    error: (e) => {
      failure = e instanceof Error ? e : new Error(String(e))
    },
  })
  decoder.configure(config)

  // Read the file in runs of about 8 MB of frames, so memory stays flat.
  const BATCH = 8 * 1024 * 1024
  let i = 0
  try {
    while (i < feed.length) {
      if (options.signal?.aborted) throw new DOMException('Cancelled.', 'AbortError')
      if (failure) throw failure
      let j = i
      let bytes = 0
      let lo = Infinity
      let hi = 0
      while (j < feed.length && bytes < BATCH) {
        const s = feed[j++]!
        bytes += s.size
        lo = Math.min(lo, s.offset)
        hi = Math.max(hi, s.offset + s.size)
      }
      // Frames next to each other in the file: one read. Spread out (keyframes only): one each.
      const block =
        hi - lo <= bytes * 1.5 ? new Uint8Array(await file.slice(lo, hi).arrayBuffer()) : null
      for (let k = i; k < j; k++) {
        const s = feed[k]!
        const data = block
          ? block.subarray(s.offset - lo, s.offset - lo + s.size)
          : new Uint8Array(await file.slice(s.offset, s.offset + s.size).arrayBuffer())
        decoder.decode(
          new EncodedVideoChunk({
            type: s.sync ? 'key' : 'delta',
            timestamp: Math.round(shownAt(index, s) * 1e6),
            duration: Math.round((s.duration / index.timescale) * 1e6),
            data,
          }),
        )
        while (decoder.decodeQueueSize > 16) await new Promise((r) => setTimeout(r, 2))
      }
      i = j
      options.onProgress?.(i / feed.length)
    }
    await decoder.flush()
    if (failure) throw failure
  } finally {
    if (decoder.state !== 'closed') decoder.close()
  }
  // Decoders hand frames back in presentation order, so `out` is already in time order.
  return out
}

// ---------------------------------------------------------------------------------------------
// Saved marks: the coach's corrected plays plus the signals, for tuning the finder later.
// ---------------------------------------------------------------------------------------------

export interface MarkedPlay {
  start: number
  end: number
  kept: boolean
  /** Where the finder put it before the coach moved it; absent for plays marked by hand. */
  suggested?: PlayRange
}

export interface MarksFile {
  format: 'scheme-hq-plays'
  version: 2
  video: { name: string; size: number; duration: number }
  plays: {
    start_ms: number
    end_ms: number
    kept: boolean
    suggested?: { start_ms: number; end_ms: number }
  }[]
  /** The finder's signals, rounded, so it can be re-run and tuned without the video. */
  signal?: { t: number[]; diff: number[]; camera: number[]; residual: number[] }
}

const ms = (s: number) => Math.round(s * 1000)
const r2 = (v: number) => Math.round(v * 100) / 100

export function marksFile(
  video: { name: string; size: number; duration: number },
  plays: readonly MarkedPlay[],
  motion?: readonly MotionSample[],
): MarksFile {
  return {
    format: 'scheme-hq-plays',
    version: 2,
    video,
    plays: plays.map((p) => ({
      start_ms: ms(p.start),
      end_ms: ms(p.end),
      kept: p.kept,
      ...(p.suggested
        ? { suggested: { start_ms: ms(p.suggested.start), end_ms: ms(p.suggested.end) } }
        : {}),
    })),
    ...(motion && motion.length
      ? {
          signal: {
            t: motion.map((m) => r2(m.t)),
            diff: motion.map((m) => r2(m.diff)),
            camera: motion.map((m) => r2(m.camera)),
            residual: motion.map((m) => r2(m.residual)),
          },
        }
      : {}),
  }
}

/** Plays from a saved marks file (this format, or one with only start_ms and end_ms). */
export function playsFromMarks(json: unknown): MarkedPlay[] | null {
  if (json == null || typeof json !== 'object') return null
  const f = json as { format?: unknown; plays?: unknown }
  if (f.format !== 'scheme-hq-plays' || !Array.isArray(f.plays)) return null
  const out: MarkedPlay[] = []
  for (const p of f.plays as Record<string, unknown>[]) {
    const s = Number(p.start_ms)
    const e = Number(p.end_ms)
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) continue
    const sug = p.suggested as { start_ms?: unknown; end_ms?: unknown } | undefined
    const ss = Number(sug?.start_ms)
    const se = Number(sug?.end_ms)
    out.push({
      start: s / 1000,
      end: e / 1000,
      kept: p.kept !== false,
      ...(sug && Number.isFinite(ss) && Number.isFinite(se)
        ? { suggested: { start: ss / 1000, end: se / 1000 } }
        : {}),
    })
  }
  return out.sort((a, b) => a.start - b.start)
}
