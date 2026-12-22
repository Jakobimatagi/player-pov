/**
 * Cut a long MP4 (a whole game, 1–3 GB) into short clips in the browser, without re-encoding and
 * without loading the whole file.
 *
 * - `readVideoIndex` reads the file in pieces (`Blob.slice`), skipping the media data, until
 *   mp4box.js has parsed the `moov` box: the video track's sample table (where each frame's bytes
 *   are and when it plays) and its sample description (codec settings). Works with `moov` at the
 *   start or the end of the file.
 * - `clipSamples` picks the frames for a time range. A clip must start on a keyframe to decode,
 *   so it starts at the last keyframe at or before the start, and ends just before the first
 *   keyframe at or after the end; it may run up to a keyframe interval long on each side.
 * - `writeClip` reads only those frames' bytes and writes a small, ordinary (not fragmented)
 *   MP4: `ftyp`, `moov`, `mdat`, video only. The sample description is copied byte for byte, so
 *   H.264 and HEVC both work and the picture is untouched.
 *
 * Nothing leaves the machine.
 */

export interface IndexedSample {
  /** Byte offset and size in the source file. */
  offset: number
  size: number
  /** Decode and presentation times, in the track's timescale. */
  dts: number
  cts: number
  duration: number
  sync: boolean
}

export interface VideoIndex {
  codec: string
  width: number
  height: number
  timescale: number
  /** Seconds. */
  duration: number
  /** Frames in decode order. */
  samples: IndexedSample[]
  /** Raw bytes of the source `stsd` box (codec settings), copied into every clip. */
  stsd: Uint8Array<ArrayBuffer>
  /** The source track's display matrix (rotation for phone video). */
  matrix: number[]
  /**
   * Composition time, in the timescale, that players show as 0 (the source's edit list; B-frame
   * video usually starts a frame or two in). Seconds below are cts minus this.
   */
  shift: number
}

/** When a frame is shown, seconds, as a `<video>` element's `currentTime` would read it. */
export function shownAt(index: VideoIndex, s: IndexedSample): number {
  return (s.cts - index.shift) / index.timescale
}

export class CutError extends Error {}

const CHUNK = 4 * 1024 * 1024

/**
 * Parse the video track's index from a (possibly huge) MP4 or MOV without reading its media
 * data. `onProgress` gets the fraction of the file scanned so far.
 */
export async function readVideoIndex(
  file: Blob,
  onProgress?: (fraction: number) => void,
): Promise<VideoIndex> {
  const { createFile, MP4BoxBuffer } = await import('mp4box')
  const mp4 = createFile(false)
  let error: string | null = null
  let ready = false
  mp4.onError = (_module, message) => {
    error = message
  }
  mp4.onReady = () => {
    ready = true
  }

  // Walk the top-level boxes ourselves: hand mp4box every box except mdat (and free/skip),
  // whose payload can be gigabytes. mp4box then parses moov wherever it sits.
  let pos = 0
  while (pos < file.size && !ready) {
    const head = new DataView(await file.slice(pos, Math.min(file.size, pos + 16)).arrayBuffer())
    if (head.byteLength < 8) break
    let size = head.getUint32(0)
    const type = String.fromCharCode(
      head.getUint8(4),
      head.getUint8(5),
      head.getUint8(6),
      head.getUint8(7),
    )
    if (size === 1) {
      if (head.byteLength < 16) break
      size = head.getUint32(8) * 2 ** 32 + head.getUint32(12)
    } else if (size === 0) {
      size = file.size - pos
    }
    if (size < 8) throw new CutError('This file is not an MP4 or MOV video, or it is damaged.')
    if (type === 'mdat' || type === 'free' || type === 'skip' || type === 'wide') {
      // Give mp4box only the header so it knows the box is there and moves past it.
      const hdrLen = head.getUint32(0) === 1 ? 16 : 8
      const hdr = await file.slice(pos, pos + hdrLen).arrayBuffer()
      mp4.appendBuffer(MP4BoxBuffer.fromArrayBuffer(hdr, pos))
      pos += size
      onProgress?.(Math.min(1, pos / file.size))
      continue
    }
    // A box mp4box needs (ftyp, moov, …): feed it whole, in pieces.
    const end = Math.min(file.size, pos + size)
    for (let at = pos; at < end; at += CHUNK) {
      const buf = await file.slice(at, Math.min(end, at + CHUNK)).arrayBuffer()
      mp4.appendBuffer(MP4BoxBuffer.fromArrayBuffer(buf, at))
      if (error) throw new CutError(`Couldn't read the video: ${error}`)
    }
    pos = end
    onProgress?.(Math.min(1, pos / file.size))
    if (type === 'moov') break
  }
  mp4.flush()
  if (error) throw new CutError(`Couldn't read the video: ${error}`)

  const info = mp4.getInfo()
  const track = info.videoTracks[0]
  if (!track) throw new CutError('No video track found in this file.')
  const trak = mp4.getTrackById(track.id)
  const raw = mp4.getTrackSamplesInfo(track.id)
  if (!raw || raw.length === 0) {
    throw new CutError(
      'This video keeps its frame index in fragments, which the cutter can’t read yet. Export it again as a regular MP4.',
    )
  }
  const samples: IndexedSample[] = raw.map((s) => ({
    offset: s.offset,
    size: s.size,
    dts: s.dts,
    cts: s.cts,
    duration: s.duration,
    sync: s.is_sync,
  }))
  const stsdBox = trak.mdia.minf.stbl.stsd as unknown as { start: number; size: number }
  const stsd = new Uint8Array(
    await file.slice(stsdBox.start, stsdBox.start + stsdBox.size).arrayBuffer(),
  )
  const tkhd = trak.tkhd as unknown as { matrix?: ArrayLike<number> }
  const timescale = track.timescale
  const elst = (trak as unknown as { edts?: { elst?: { entries?: { media_time: number }[] } } })
    .edts?.elst?.entries
  const firstEdit = elst?.find((e) => e.media_time >= 0)
  // The edit's media_time is in the track timescale.
  const shift = firstEdit ? firstEdit.media_time : 0
  const last = samples.reduce((m, s) => Math.max(m, s.cts + s.duration), 0) - shift
  return {
    codec: track.codec,
    width: track.video?.width ?? track.track_width,
    height: track.video?.height ?? track.track_height,
    timescale,
    duration: last / timescale,
    samples,
    stsd,
    matrix: tkhd.matrix ? Array.from(tkhd.matrix) : [65536, 0, 0, 0, 65536, 0, 0, 0, 1073741824],
    shift,
  }
}

/** Presentation times of the keyframes, seconds, in order. */
export function keyframeTimes(index: VideoIndex): number[] {
  return index.samples
    .filter((s) => s.sync)
    .map((s) => shownAt(index, s))
    .sort((a, b) => a - b)
}

/**
 * The frames, in decode order, for the range [start, end) seconds: from the last keyframe at or
 * before `start` to just before the first keyframe at or after `end` (so every frame decodes).
 * Returns indexes into `index.samples`.
 */
export function clipSamples(
  index: VideoIndex,
  start: number,
  end: number,
): { from: number; to: number } {
  const s = index.samples
  if (s.length === 0) throw new CutError('The video has no frames.')
  let from = 0
  for (let i = 0; i < s.length; i++) {
    if (s[i]!.sync && shownAt(index, s[i]!) <= start + 1e-6) from = i
    else if (s[i]!.sync) break
  }
  let to = s.length
  for (let i = from + 1; i < s.length; i++) {
    if (s[i]!.sync && shownAt(index, s[i]!) >= end - 1e-6) {
      to = i
      break
    }
  }
  return { from, to }
}

// ---------------------------------------------------------------------------------------------
// A minimal MP4 writer.
// ---------------------------------------------------------------------------------------------

class Writer {
  private parts: Uint8Array<ArrayBuffer>[] = []
  private stack: { at: number; part: number }[] = []
  size = 0
  u8(v: number) {
    this.bytes(Uint8Array.of(v & 0xff))
  }
  u16(v: number) {
    this.bytes(Uint8Array.of((v >>> 8) & 0xff, v & 0xff))
  }
  u32(v: number) {
    const b = new Uint8Array(4)
    new DataView(b.buffer).setUint32(0, v >>> 0)
    this.bytes(b)
  }
  i32(v: number) {
    const b = new Uint8Array(4)
    new DataView(b.buffer).setInt32(0, v | 0)
    this.bytes(b)
  }
  u64(v: number) {
    this.u32(Math.floor(v / 2 ** 32))
    this.u32(v % 2 ** 32)
  }
  str(s: string) {
    this.bytes(new TextEncoder().encode(s))
  }
  bytes(b: Uint8Array<ArrayBuffer>) {
    this.parts.push(b)
    this.size += b.byteLength
  }
  zeros(n: number) {
    this.bytes(new Uint8Array(n))
  }
  open(type: string, version?: number, flags = 0) {
    this.stack.push({ at: this.size, part: this.parts.length })
    this.u32(0)
    this.str(type)
    if (version != null) {
      this.u8(version)
      this.u8(flags >> 16)
      this.u16(flags & 0xffff)
    }
  }
  close() {
    const { at, part } = this.stack.pop()!
    const size = this.size - at
    const b = new Uint8Array(4)
    new DataView(b.buffer).setUint32(0, size)
    // The size field is its own 4-byte part (see `open`).
    this.parts[part] = b
  }
  result(): Uint8Array<ArrayBuffer>[] {
    return this.parts
  }
}

function moovFor(index: VideoIndex, picked: IndexedSample[], mdatDataOffset: number): Writer {
  const ts = index.timescale
  const dts0 = picked[0]!.dts
  const minCts = Math.min(...picked.map((s) => s.cts)) - dts0
  const mediaDuration = picked.reduce((sum, s) => sum + s.duration, 0)
  const MOVIE_TS = 1000
  const shown = Math.max(0, mediaDuration - minCts)
  const movieDuration = Math.round((shown / ts) * MOVIE_TS)
  const w = new Writer()
  w.open('moov')
  {
    w.open('mvhd', 0)
    w.u32(0)
    w.u32(0)
    w.u32(MOVIE_TS)
    w.u32(movieDuration)
    w.u32(0x00010000) // rate
    w.u16(0x0100) // volume
    w.zeros(10)
    for (const m of [65536, 0, 0, 0, 65536, 0, 0, 0, 1073741824]) w.i32(m)
    w.zeros(24)
    w.u32(2) // next track id
    w.close()

    w.open('trak')
    w.open('tkhd', 0, 3)
    w.u32(0)
    w.u32(0)
    w.u32(1) // track id
    w.u32(0)
    w.u32(movieDuration)
    w.zeros(8)
    w.u16(0) // layer
    w.u16(0) // alternate group
    w.u16(0) // volume
    w.u16(0)
    for (const m of index.matrix) w.i32(m)
    w.u32(index.width * 65536)
    w.u32(index.height * 65536)
    w.close()

    // Edit list: skip the composition delay of B-frames so the clip starts at 0.
    w.open('edts')
    w.open('elst', 0)
    w.u32(1)
    w.u32(movieDuration)
    w.i32(minCts)
    w.u32(0x00010000)
    w.close()
    w.close()

    w.open('mdia')
    w.open('mdhd', 0)
    w.u32(0)
    w.u32(0)
    w.u32(ts)
    w.u32(mediaDuration)
    w.u16(0x55c4) // 'und'
    w.u16(0)
    w.close()
    w.open('hdlr', 0)
    w.u32(0)
    w.str('vide')
    w.zeros(12)
    w.str('Scheme HQ clip\0')
    w.close()
    w.open('minf')
    w.open('vmhd', 0, 1)
    w.zeros(8)
    w.close()
    w.open('dinf')
    w.open('dref', 0)
    w.u32(1)
    w.open('url ', 0, 1)
    w.close()
    w.close()
    w.close()
    w.open('stbl')
    w.bytes(index.stsd)
    // stts: run-length durations.
    const runs: [number, number][] = []
    for (const s of picked) {
      const last = runs[runs.length - 1]
      if (last && last[1] === s.duration) last[0]++
      else runs.push([1, s.duration])
    }
    w.open('stts', 0)
    w.u32(runs.length)
    for (const [n, d] of runs) {
      w.u32(n)
      w.u32(d)
    }
    w.close()
    // ctts when presentation differs from decode order (B-frames).
    const offsets = picked.map((s) => s.cts - s.dts)
    if (offsets.some((o) => o !== 0)) {
      const cr: [number, number][] = []
      for (const o of offsets) {
        const last = cr[cr.length - 1]
        if (last && last[1] === o) last[0]++
        else cr.push([1, o])
      }
      const signed = cr.some(([, o]) => o < 0)
      w.open('ctts', signed ? 1 : 0)
      w.u32(cr.length)
      for (const [n, o] of cr) {
        w.u32(n)
        w.i32(o)
      }
      w.close()
    }
    const syncs = picked.flatMap((s, i) => (s.sync ? [i + 1] : []))
    if (syncs.length < picked.length) {
      w.open('stss', 0)
      w.u32(syncs.length)
      for (const n of syncs) w.u32(n)
      w.close()
    }
    w.open('stsc', 0)
    w.u32(1)
    w.u32(1)
    w.u32(picked.length)
    w.u32(1)
    w.close()
    w.open('stsz', 0)
    w.u32(0)
    w.u32(picked.length)
    for (const s of picked) w.u32(s.size)
    w.close()
    w.open('co64', 0)
    w.u32(1)
    w.u64(mdatDataOffset)
    w.close()
    w.close() // stbl
    w.close() // minf
    w.close() // mdia
    w.close() // trak
  }
  w.close()
  return w
}

/** Read the frames of [start, end) seconds from `file` and write them as a short MP4. */
export async function writeClip(
  file: Blob,
  index: VideoIndex,
  start: number,
  end: number,
): Promise<Blob> {
  const { from, to } = clipSamples(index, start, end)
  const picked = index.samples.slice(from, to)
  if (picked.length === 0) throw new CutError('That range has no frames.')

  const ftyp = new Writer()
  ftyp.open('ftyp')
  ftyp.str('isom')
  ftyp.u32(0x200)
  for (const b of ['isom', 'iso2', 'mp41']) ftyp.str(b)
  ftyp.close()

  // The moov's size doesn't depend on the offset it holds (co64 is fixed width).
  const draft = moovFor(index, picked, 0)
  const dataBytes = picked.reduce((n, s) => n + s.size, 0)
  const largeMdat = dataBytes + 8 > 0xffffffff
  const mdatHeader = largeMdat ? 16 : 8
  const dataOffset = ftyp.size + draft.size + mdatHeader
  const moov = moovFor(index, picked, dataOffset)

  const mdat = new Uint8Array(mdatHeader)
  const dv = new DataView(mdat.buffer)
  if (largeMdat) {
    dv.setUint32(0, 1)
    mdat.set(new TextEncoder().encode('mdat'), 4)
    dv.setUint32(8, Math.floor((dataBytes + 16) / 2 ** 32))
    dv.setUint32(12, (dataBytes + 16) % 2 ** 32)
  } else {
    dv.setUint32(0, dataBytes + 8)
    mdat.set(new TextEncoder().encode('mdat'), 4)
  }

  // The frames' bytes, read in runs where they sit next to each other in the source.
  const parts: BlobPart[] = [...ftyp.result(), ...moov.result(), mdat]
  let i = 0
  while (i < picked.length) {
    let j = i + 1
    let endAt = picked[i]!.offset + picked[i]!.size
    while (j < picked.length && picked[j]!.offset === endAt) {
      endAt += picked[j]!.size
      j++
    }
    parts.push(file.slice(picked[i]!.offset, endAt))
    i = j
  }
  return new Blob(parts, { type: 'video/mp4' })
}
