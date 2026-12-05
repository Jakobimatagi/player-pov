/**
 * Sample frames from a local clip at about 10 fps (issue #101). Nothing leaves the machine.
 *
 * Primary path: demux the MP4 with mp4box.js and decode with WebCodecs `VideoDecoder`, keeping
 * only the frames nearest each sample time (the rest are closed straight away). Fallback, where
 * WebCodecs or the demux fails: a hidden `<video>` seeked to each sample time, waiting for the
 * frame to be presented (`requestVideoFrameCallback`) before grabbing it as an `ImageBitmap`.
 *
 * Frames are yielded one at a time; the decoder only runs ahead while the consumer keeps up, so
 * at most a handful of frames are alive at once. Hand each frame to the detector (which closes
 * it) or call `close()` on it yourself.
 *
 * mp4box.js is imported on first use, so it stays out of the page bundle.
 */

export const DEFAULT_SAMPLE_FPS = 10

export interface SampledFrame {
  /** 0-based index among sampled frames. */
  index: number
  /** Media time in seconds. */
  t: number
  frame: VideoFrame | ImageBitmap
  width: number
  height: number
}

export interface SampleOptions {
  fps?: number
  signal?: AbortSignal
  /** Force a path; `auto` tries WebCodecs and falls back to `<video>`. */
  path?: 'auto' | 'webcodecs' | 'video'
  /** Called once, with the path in use, before the first frame. */
  onPath?: (path: 'webcodecs' | 'video') => void
}

/** Sample times `0, 1/fps, 2/fps, …` strictly before `duration`. */
export function sampleTimes(duration: number, fps: number): number[] {
  if (!(duration > 0) || !(fps > 0)) return []
  const n = Math.ceil(duration * fps - 1e-9)
  return Array.from({ length: n }, (_, i) => i / fps)
}

/**
 * Picks frames from a stream in presentation order: keep a frame when it reaches the next sample
 * time (less `tolerance`, half a source frame, so 29.97 fps timestamps that land a hair early
 * still count), then move the target on by `1/fps`. Several targets passed at once (a gap in the
 * stream) yield one frame, not duplicates.
 */
export class FrameSelector {
  private next = 0
  constructor(
    private readonly fps: number,
    private readonly tolerance: number,
  ) {}

  /** True when the frame at `t` seconds should be kept. */
  take(t: number): boolean {
    if (t + this.tolerance < this.next) return false
    const step = 1 / this.fps
    while (this.next <= t + this.tolerance) this.next += step
    return true
  }
}

function abortError(): DOMException {
  return new DOMException('Sampling was cancelled.', 'AbortError')
}

export async function* sampleFrames(
  file: Blob,
  opts: SampleOptions = {},
): AsyncGenerator<SampledFrame> {
  const fps = opts.fps ?? DEFAULT_SAMPLE_FPS
  const path = opts.path ?? 'auto'
  if (path !== 'video' && typeof VideoDecoder !== 'undefined') {
    let demuxed: Demuxed | null
    try {
      demuxed = await demux(file)
      const support = await VideoDecoder.isConfigSupported(demuxed.config)
      if (!support.supported) throw new Error(`Can't decode ${demuxed.config.codec}.`)
    } catch (e) {
      if (path === 'webcodecs') throw e
      demuxed = null
    }
    if (demuxed) {
      opts.onPath?.('webcodecs')
      yield* decodeFrames(demuxed, fps, opts.signal)
      return
    }
  } else if (path === 'webcodecs') {
    throw new Error('This browser has no WebCodecs VideoDecoder.')
  }
  opts.onPath?.('video')
  yield* videoElementFrames(file, fps, opts.signal)
}

// --- WebCodecs -------------------------------------------------------------------------------

interface Demuxed {
  config: VideoDecoderConfig
  chunks: EncodedVideoChunk[]
  /** Duration of one source frame, seconds. */
  frameDuration: number
}

async function demux(file: Blob): Promise<Demuxed> {
  const { createFile, DataStream, Endianness, MP4BoxBuffer } = await import('mp4box')
  const buffer = await file.arrayBuffer()
  const mp4 = createFile()
  let error: string | null = null
  let config: VideoDecoderConfig | null = null
  let trackId = -1
  let expected = 0
  const chunks: EncodedVideoChunk[] = []

  mp4.onError = (_module, message) => {
    error = message
  }
  mp4.onReady = (info) => {
    const track = info.videoTracks[0]
    if (!track) {
      error = 'The clip has no video track.'
      return
    }
    const entry = mp4.getTrackById(track.id).mdia.minf.stbl.stsd.entries[0] as
      { avcC?: Writable; hvcC?: Writable; vpcC?: Writable; av1C?: Writable } | undefined
    const box = entry?.avcC ?? entry?.hvcC ?? entry?.vpcC ?? entry?.av1C
    let description: Uint8Array | undefined
    if (box) {
      const stream = new DataStream(undefined, 0, Endianness.BIG_ENDIAN)
      box.write(stream)
      description = new Uint8Array(stream.buffer, 8) // skip the box header
    }
    trackId = track.id
    expected = track.nb_samples
    config = {
      codec: track.codec.startsWith('vp08') ? 'vp8' : track.codec,
      codedWidth: track.video?.width ?? track.track_width,
      codedHeight: track.video?.height ?? track.track_height,
      description,
    }
    mp4.setExtractionOptions(track.id, undefined, { nbSamples: Infinity })
    mp4.start()
  }
  mp4.onSamples = (id, _user, samples) => {
    if (id !== trackId) return
    for (const s of samples) {
      if (!s.data) continue
      chunks.push(
        new EncodedVideoChunk({
          type: s.is_sync ? 'key' : 'delta',
          timestamp: Math.round((s.cts * 1e6) / s.timescale),
          duration: Math.round((s.duration * 1e6) / s.timescale),
          data: s.data,
        }),
      )
    }
    mp4.releaseUsedSamples(id, samples.length)
  }

  mp4.appendBuffer(MP4BoxBuffer.fromArrayBuffer(buffer, 0))
  mp4.flush()

  if (error) throw new Error(error)
  if (!config || chunks.length === 0) throw new Error('No video samples found in the clip.')
  if (expected && chunks.length < expected) {
    throw new Error(`Only ${chunks.length} of ${expected} video samples could be read.`)
  }
  const frameDuration = (chunks[0]?.duration ?? 0) / 1e6 || 1 / 30
  return { config, chunks, frameDuration }
}

interface Writable {
  write(stream: unknown): void
}

async function* decodeFrames(
  { config, chunks, frameDuration }: Demuxed,
  fps: number,
  signal?: AbortSignal,
): AsyncGenerator<SampledFrame> {
  const selector = new FrameSelector(fps, frameDuration / 2)
  const ready: VideoFrame[] = []
  let failure: Error | null = null
  let wake: (() => void) | null = null
  const notify = () => {
    wake?.()
    wake = null
  }
  const decoder = new VideoDecoder({
    output: (frame) => {
      if (selector.take(frame.timestamp / 1e6)) ready.push(frame)
      else frame.close()
      notify()
    },
    error: (e) => {
      failure = e instanceof Error ? e : new Error(String(e))
      notify()
    },
  })
  decoder.addEventListener('dequeue', notify)
  // Wakes on an output, an error or a `dequeue`; the timer covers browsers without `dequeue`.
  const waitForDecoder = () =>
    new Promise<void>((r) => {
      const timer = setTimeout(notify, 50)
      wake = () => {
        clearTimeout(timer)
        r()
      }
    })

  let index = 0
  try {
    decoder.configure(config)
    let fed = 0
    // Keep a few chunks queued so the decoder stays busy, but no more than the consumer needs.
    while (fed < chunks.length || ready.length > 0) {
      if (signal?.aborted) throw abortError()
      if (failure) throw failure
      const frame = ready.shift()
      if (frame) {
        yield {
          index: index++,
          t: frame.timestamp / 1e6,
          frame,
          width: frame.displayWidth,
          height: frame.displayHeight,
        }
        continue
      }
      while (fed < chunks.length && decoder.decodeQueueSize < 8) decoder.decode(chunks[fed++]!)
      if (fed < chunks.length || decoder.decodeQueueSize > 0) await waitForDecoder()
    }
    await decoder.flush()
    if (failure) throw failure
    for (let frame = ready.shift(); frame; frame = ready.shift()) {
      if (signal?.aborted) {
        frame.close()
        throw abortError()
      }
      yield {
        index: index++,
        t: frame.timestamp / 1e6,
        frame,
        width: frame.displayWidth,
        height: frame.displayHeight,
      }
    }
  } finally {
    for (const f of ready) f.close()
    if (decoder.state !== 'closed') decoder.close()
  }
}

// --- <video> fallback ------------------------------------------------------------------------

function once(target: EventTarget, event: string, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      target.removeEventListener(event, onEvent)
      target.removeEventListener('error', onError)
      signal?.removeEventListener('abort', onAbort)
    }
    const onEvent = () => {
      cleanup()
      resolve()
    }
    const onError = () => {
      cleanup()
      reject(new Error('The browser could not play this clip.'))
    }
    const onAbort = () => {
      cleanup()
      reject(abortError())
    }
    target.addEventListener(event, onEvent)
    target.addEventListener('error', onError)
    signal?.addEventListener('abort', onAbort)
  })
}

/** Resolve with the media time of the next presented frame (or the current time without rVFC). */
function presented(video: HTMLVideoElement): Promise<number> {
  if (typeof video.requestVideoFrameCallback !== 'function') {
    return Promise.resolve(video.currentTime)
  }
  return new Promise((resolve) => {
    // A seek to the frame already shown may present nothing new; don't wait forever.
    const timer = setTimeout(() => resolve(video.currentTime), 250)
    video.requestVideoFrameCallback((_now, meta) => {
      clearTimeout(timer)
      resolve(meta.mediaTime)
    })
  })
}

async function* videoElementFrames(
  file: Blob,
  fps: number,
  signal?: AbortSignal,
): AsyncGenerator<SampledFrame> {
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  try {
    const loaded = once(video, 'loadeddata', signal)
    video.src = url
    await loaded
    let index = 0
    for (const t of sampleTimes(video.duration, fps)) {
      if (signal?.aborted) throw abortError()
      const seeked = once(video, 'seeked', signal)
      const shown = presented(video)
      video.currentTime = t
      await seeked
      const mediaTime = await shown
      const frame = await createImageBitmap(video)
      yield {
        index: index++,
        t: Number.isFinite(mediaTime) ? mediaTime : t,
        frame,
        width: frame.width,
        height: frame.height,
      }
    }
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}
