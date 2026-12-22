/**
 * Suggest where each play is in a whole-game video, so the coach only checks and nudges.
 *
 * `scanMotion` decodes the video in the browser (WebCodecs) at about 2 frames a second, shrinks
 * each frame to a 48×27 thumbnail and records how much the picture changed since the last one.
 * It reads the file in pieces, so a 2 GB game is fine. When keyframes come often (every 2 s or
 * less) only keyframes are decoded, which is much faster.
 *
 * `segmentPlays` turns that change signal into plays, from two cues:
 * - Hard cuts. Film recorded play by play (the camera stops between plays) has a jump in the
 *   picture at every new recording. When most stretches between jumps are play-length, each
 *   stretch is a play.
 * - Activity. On film that runs continuously, the picture changes more during a play (players
 *   run, the camera pans and zooms to follow) than between plays (huddle, walking to the line).
 *   Runs of high change, padded a little before (the snap) and after, are plays.
 *
 * Both are guesses; the coach marks or fixes plays by hand on the same screen.
 */
import { shownAt, type VideoIndex } from './mp4Cut'

export interface MotionSample {
  /** Seconds, as the video element shows time. */
  t: number
  /** Mean absolute change from the previous thumbnail, 0–255. */
  diff: number
}

export interface PlayRange {
  start: number
  end: number
}

export interface SegmentOptions {
  /** Change that counts as a hard cut, at least. Default 38. */
  cutDiff?: number
  /** Shortest play, seconds. Default 3. */
  minPlay?: number
  /** Longest stretch between cuts still read as one play. Default 30. */
  maxPlay?: number
  /** Gap that splits two active runs, seconds. Default 2.5. */
  mergeGap?: number
  /** Seconds added before an active run (the snap comes just before the motion). Default 2. */
  padBefore?: number
  /** Seconds added after. Default 1. */
  padAfter?: number
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const s = [...values].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]!
}

/** Threshold between two groups of values (Otsu), on a 64-bin histogram. */
function otsu(values: readonly number[]): number {
  const lo = Math.min(...values)
  const hi = Math.max(...values)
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

/** Plays from the change signal. Pure. */
export function segmentPlays(
  samples: readonly MotionSample[],
  duration: number,
  options: SegmentOptions = {},
): PlayRange[] {
  const o = {
    cutDiff: 38,
    minPlay: 3,
    maxPlay: 30,
    mergeGap: 2.5,
    padBefore: 2,
    padAfter: 1,
    ...options,
  }
  if (samples.length < 4) return []
  const diffs = samples.map((s) => s.diff)
  const med = median(diffs)
  const cutAt = Math.max(o.cutDiff, med * 6)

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

  // Continuous film: smoothed activity, split by Otsu, within each stretch.
  const step = (samples[samples.length - 1]!.t - samples[0]!.t) / (samples.length - 1) || 0.5
  const win = Math.max(1, Math.round(1.5 / step))
  const activity = samples.map((_, i) => {
    const part = diffs.slice(Math.max(0, i - win), i + win + 1).filter((d) => d < cutAt)
    return median(part)
  })
  const sorted = [...activity].sort((a, b) => a - b)
  const core = sorted.slice(Math.floor(sorted.length * 0.05), Math.ceil(sorted.length * 0.95))
  const thr = otsu(core.length ? core : sorted)

  const runs: PlayRange[] = []
  let runStart: number | null = null
  samples.forEach((s, i) => {
    const on = activity[i]! > thr && s.diff < cutAt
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
  return merged
    .filter((r) => r.end - r.start >= o.minPlay)
    .map((r) => {
      // Pad, but not across a cut.
      const before = Math.max(0, ...bounds.filter((b) => b <= r.start))
      const after = Math.min(duration, ...bounds.filter((b) => b >= r.end))
      return {
        start: Math.max(before, r.start - o.padBefore),
        end: Math.min(after, r.end + o.padAfter),
      }
    })
}

// ---------------------------------------------------------------------------------------------
// Browser: decode and measure change.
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

const THUMB_W = 48
const THUMB_H = 27

export interface ScanOptions {
  /** Thumbnails per second. Default 2. */
  fps?: number
  signal?: AbortSignal
  onProgress?: (fraction: number) => void
}

/** Decode the video at about `fps` and measure frame-to-frame change. Browser only. */
export async function scanMotion(
  file: Blob,
  index: VideoIndex,
  options: ScanOptions = {},
): Promise<MotionSample[]> {
  const fps = options.fps ?? 2
  if (typeof VideoDecoder === 'undefined') {
    throw new Error('This browser can’t decode video here. Use Chrome, or mark plays by hand.')
  }
  const config: VideoDecoderConfig = {
    codec: index.codec.startsWith('vp08') ? 'vp8' : index.codec,
    codedWidth: index.width,
    codedHeight: index.height,
    ...(decoderDescription(index.stsd) ? { description: decoderDescription(index.stsd) } : {}),
    hardwareAcceleration: 'prefer-hardware',
  }
  const support = await VideoDecoder.isConfigSupported(config)
  if (!support.supported) throw new Error(`This browser can’t decode ${index.codec} video.`)

  const samples = index.samples
  const keys = samples.filter((s) => s.sync)
  const keyGap = keys.length > 1 ? index.duration / keys.length : Infinity
  const keysOnly = keyGap <= 2.1
  const feed = keysOnly ? keys : samples

  const canvas = new OffscreenCanvas(THUMB_W, THUMB_H)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('No 2D canvas available.')
  const out: MotionSample[] = []
  let prev: Uint8ClampedArray | null = null
  let nextT = 0
  let failure: Error | null = null

  const decoder = new VideoDecoder({
    output: (frame) => {
      const t = frame.timestamp / 1e6
      if (keysOnly || t + 0.02 >= nextT) {
        nextT = t + 1 / fps
        ctx.drawImage(frame, 0, 0, THUMB_W, THUMB_H)
        const px = ctx.getImageData(0, 0, THUMB_W, THUMB_H).data
        let diff = 0
        if (prev) {
          for (let i = 0; i < px.length; i += 4) {
            diff +=
              Math.abs(px[i]! - prev[i]!) +
              Math.abs(px[i + 1]! - prev[i + 1]!) +
              Math.abs(px[i + 2]! - prev[i + 2]!)
          }
          diff /= (px.length / 4) * 3
        }
        prev = new Uint8ClampedArray(px)
        out.push({ t, diff })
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
      while (j < feed.length && bytes < BATCH) bytes += feed[j++]!.size
      const lo = Math.min(...feed.slice(i, j).map((s) => s.offset))
      const hi = Math.max(...feed.slice(i, j).map((s) => s.offset + s.size))
      // Contiguous frames: one read. Keyframes only are spread out: one read each.
      const span = hi - lo
      const blob =
        span <= bytes * 1.5 ? new Uint8Array(await file.slice(lo, hi).arrayBuffer()) : null
      for (let k = i; k < j; k++) {
        const s = feed[k]!
        const data = blob
          ? blob.subarray(s.offset - lo, s.offset - lo + s.size)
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
