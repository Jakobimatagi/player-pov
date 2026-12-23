import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
} from 'react'
import { Link, useNavigate } from 'react-router'
import {
  ArrowLeft,
  ClipboardCheck,
  ClipboardPen,
  Download,
  FileJson,
  FileVideo,
  FolderDown,
  Play,
  RotateCcw,
  ScanSearch,
  Trash2,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { CutError, readVideoIndex, writeClip, type VideoIndex } from './mp4Cut'
import {
  marksFile,
  playsFromMarks,
  scanMotion,
  segmentPlays,
  type MarkedPlay,
  type MotionSample,
} from './findPlays'
import { TrackClip } from './TrackClip'
import { getAuthSnap, startAuth, subscribeAuth } from '../auth/session'
import { supabase } from '../data/supabase'
import { loadSavedClips, saveImport } from '../data/filmImport'
import { saveGameColors } from './gameColors'
import { saveGameColorsRemote } from '../data/gameColors'
import type { HashRule } from '../field/fieldConfig'
import { uploadClipVideo } from '../data/clipVideos'
import { parseClipName } from './hudlExport'
import { EXAMPLE_GAME, rememberExport } from '../chart/exportSession'
import type { ExportFile } from './exportFiles'
import { readExport } from './hudlImport'
import type { PlayResult } from './trackTest'

/**
 * Cut a whole-game video into one clip per play, on this computer (/chart/cut).
 *
 * The coach drops the game file (MP4 or MOV, any size). The page finds the plays on its own and
 * lists them with a picture of each; the coach keeps, nudges or drops each one, marks any it
 * missed with I and O, and saves the plays as short MP4s. The file is read in pieces and never
 * uploaded; clips are cut on keyframes without re-encoding.
 *
 * "Save marks" writes the plays as the coach left them, where the finder first put them and the
 * finder's motion signals, so the finder can be tuned on real film without the video.
 */

interface Row extends MarkedPlay {
  id: number
}

type Stage =
  | { kind: 'idle' }
  | { kind: 'indexing'; name: string; fraction: number }
  | { kind: 'ready' }
  | { kind: 'scanning'; fraction: number }
  | { kind: 'saving'; done: number; total: number }

const message = (err: unknown, fallback: string) =>
  err instanceof CutError || err instanceof Error ? err.message : fallback

function clock(t: number): string {
  const m = Math.floor(t / 60)
  const s = t - m * 60
  return `${m}:${s.toFixed(1).padStart(4, '0')}`
}

const baseName = (name: string) => name.replace(/\.[^.]+$/, '')
const clipName = (base: string, n: number) => `${base} - Play ${String(n).padStart(3, '0')}.mp4`

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

interface DirectoryHandle {
  getFileHandle(
    name: string,
    options: { create: boolean },
  ): Promise<{
    createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>
  }>
}
type DirectoryPicker = (options?: { mode?: 'readwrite' }) => Promise<DirectoryHandle>
const pickDirectory = (): DirectoryPicker | null =>
  typeof window !== 'undefined' && 'showDirectoryPicker' in window
    ? (window as unknown as { showDirectoryPicker: DirectoryPicker }).showDirectoryPicker
    : null

const isVideo = (f: File) => /^video\//.test(f.type) || /\.(mp4|mov|m4v)$/i.test(f.name)
const isMarks = (f: File) => /\.json$/i.test(f.name)

let nextId = 1

/** A small picture of the video at time t, from a hidden <video>. */
async function grab(video: HTMLVideoElement, t: number): Promise<string | null> {
  await new Promise<void>((resolve) => {
    const done = () => {
      video.removeEventListener('seeked', done)
      resolve()
    }
    video.addEventListener('seeked', done)
    video.currentTime = t
    setTimeout(done, 1500)
  })
  const canvas = document.createElement('canvas')
  canvas.width = 160
  canvas.height = 90
  const ctx = canvas.getContext('2d')
  if (!ctx || video.videoWidth === 0) return null
  ctx.drawImage(video, 0, 0, 160, 90)
  return canvas.toDataURL('image/jpeg', 0.7)
}

export function CutGamePage() {
  const snap = useSyncExternalStore(subscribeAuth, getAuthSnap, getAuthSnap)
  const demo = supabase == null
  const navigate = useNavigate()
  const [opponent, setOpponent] = useState('')
  const [ourName, setOurName] = useState('')
  const [ourColor, setOurColor] = useState('#b91c1c') // raw colour: a jersey colour the coach picks, not a theme colour
  const [theirColor, setTheirColor] = useState('#f5f5f5') // raw colour: a jersey colour the coach picks, not a theme colour
  const [hashRule, setHashRule] = useState<HashRule>('NFHS')
  const [adding, setAdding] = useState<{
    what: 'reading' | 'uploading'
    done: number
    total: number
  } | null>(null)
  useEffect(() => {
    startAuth()
  }, [])
  const [file, setFile] = useState<File | null>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [index, setIndex] = useState<VideoIndex | null>(null)
  const [stage, setStage] = useState<Stage>({ kind: 'idle' })
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [motion, setMotion] = useState<MotionSample[] | null>(null)
  const [thumbs, setThumbs] = useState<Map<number, { t: number; url: string }>>(new Map())
  const [markIn, setMarkIn] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const [abort, setAbort] = useState<AbortController | null>(null)
  const [previewId, setPreviewId] = useState<number | null>(null)
  const [playhead, setPlayhead] = useState(0)
  const [tracking, setTracking] = useState<{ id: number; n: number } | null>(null)
  const [results, setResults] = useState<Map<number, PlayResult>>(new Map())
  const video = useRef<HTMLVideoElement>(null)
  const still = useRef<HTMLVideoElement>(null)

  useEffect(() => () => void (src && URL.revokeObjectURL(src)), [src])

  const findPlays = useCallback(async (f: File, idx: VideoIndex) => {
    setError(null)
    const controller = new AbortController()
    setAbort(controller)
    setStage({ kind: 'scanning', fraction: 0 })
    try {
      const signal = await scanMotion(f, idx, {
        signal: controller.signal,
        onProgress: (fraction) => setStage({ kind: 'scanning', fraction }),
      })
      setMotion(signal)
      const found = segmentPlays(signal, idx.duration)
      setRows((list) => {
        // Plays already marked by hand stay; found plays fill in around them.
        const fresh = found
          .filter((p) => !list.some((m) => m.start < p.end && p.start < m.end))
          .map((p) => ({ ...p, kept: true, suggested: { ...p }, id: nextId++ }))
        return [...list, ...fresh].sort((a, b) => a.start - b.start)
      })
      setNotice(
        found.length
          ? `Found ${found.length} plays. Check each one: keep it, nudge it or drop it.`
          : null,
      )
      if (found.length === 0) setError('No plays stood out. Mark them by hand with I and O.')
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(message(err, 'Finding plays failed. Mark them by hand with I and O.'))
      }
    } finally {
      setAbort(null)
      setStage({ kind: 'ready' })
    }
  }, [])

  async function loadMarks(f: File): Promise<boolean> {
    try {
      const plays = playsFromMarks(JSON.parse(await f.text()))
      if (!plays) throw new Error('That file isn’t a Scheme HQ marks file.')
      setRows(plays.map((p) => ({ ...p, id: nextId++ })))
      setNotice(`Loaded ${plays.length} plays from ${f.name}.`)
      return true
    } catch (err) {
      setError(message(err, 'Couldn’t read that marks file.'))
      return false
    }
  }

  async function open(f: File, marks?: File) {
    setError(null)
    setNotice(null)
    setRows([])
    setMotion(null)
    setThumbs(new Map())
    setMarkIn(null)
    setIndex(null)
    setFile(f)
    setSrc((old) => {
      if (old) URL.revokeObjectURL(old)
      return URL.createObjectURL(f)
    })
    setStage({ kind: 'indexing', name: f.name, fraction: 0 })
    let idx: VideoIndex
    try {
      idx = await readVideoIndex(f, (fraction) =>
        setStage({ kind: 'indexing', name: f.name, fraction }),
      )
    } catch (err) {
      setError(message(err, 'Couldn’t read that video.'))
      setStage({ kind: 'idle' })
      return
    }
    setIndex(idx)
    if (marks && (await loadMarks(marks))) {
      setStage({ kind: 'ready' })
      return
    }
    void findPlays(f, idx)
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDragging(false)
    const files = [...e.dataTransfer.files]
    const v = files.find(isVideo)
    const m = files.find(isMarks)
    if (v) void open(v, m)
    else if (m && index) void loadMarks(m)
    else setError('Drop a video file (MP4 or MOV).')
  }

  const now = () => video.current?.currentTime ?? 0

  const markStart = useCallback(() => setMarkIn(now()), [])
  const markEnd = useCallback(() => {
    const t = now()
    if (markIn != null && t - markIn > 0.3) {
      setRows((list) =>
        [...list, { id: nextId++, start: markIn, end: t, kept: true }].sort(
          (a, b) => a.start - b.start,
        ),
      )
      setMarkIn(null)
    }
  }, [markIn])

  useEffect(() => {
    if (index == null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return
      const v = video.current
      if (!v) return
      if (e.key === 'i' || e.key === 'I') markStart()
      else if (e.key === 'o' || e.key === 'O') markEnd()
      else if (e.key === 'ArrowLeft')
        v.currentTime = Math.max(0, v.currentTime - (e.shiftKey ? 5 : 1))
      else if (e.key === 'ArrowRight')
        v.currentTime = Math.min(v.duration, v.currentTime + (e.shiftKey ? 5 : 1))
      else if (e.key === ' ') {
        if (v.paused) void v.play()
        else v.pause()
      } else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, markStart, markEnd])

  // Pictures for the list, one play at a time, from a hidden copy of the video.
  useEffect(() => {
    const v = still.current
    if (!v || stage.kind === 'scanning') return
    const want = rows.find((r) => {
      const t = Math.min(r.end, r.start + 1.5)
      return Math.abs((thumbs.get(r.id)?.t ?? -1) - t) > 0.05
    })
    if (!want) return
    let cancelled = false
    const t = Math.min(want.end, want.start + 1.5)
    void grab(v, t).then((url) => {
      if (cancelled) return
      setThumbs((m) => new Map(m).set(want.id, { t, url: url ?? '' }))
    })
    return () => {
      cancelled = true
    }
  }, [rows, thumbs, stage.kind])

  const update = (id: number, change: Partial<Row>) =>
    setRows((list) =>
      list
        .map((p) => (p.id === id ? { ...p, ...change } : p))
        .filter((p) => p.end - p.start > 0.3)
        .sort((a, b) => a.start - b.start),
    )

  const nudge = (p: Row, edge: 'start' | 'end', by: number) => {
    const max = index?.duration ?? Infinity
    update(p.id, { [edge]: Math.min(max, Math.max(0, p[edge] + by)) })
  }

  /** Play just this play, start to end, and stop there. */
  const watch = (p: Row) => {
    const v = video.current
    if (!v) return
    setPreviewId(p.id)
    v.currentTime = p.start
    void v.play()
    v.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }

  // The play being previewed, as it stands now (nudges move its range too).
  const preview = previewId == null ? null : (rows.find((r) => r.id === previewId) ?? null)

  function onTime(v: HTMLVideoElement) {
    setPlayhead(v.currentTime)
    // Stop at the end of the play being previewed (only while playing, so a seek past it
    // doesn't loop).
    if (preview && !v.paused && v.currentTime >= preview.end) v.pause()
  }

  /**
   * Add the kept plays to Scheme HQ as a game, then chart them. Each play becomes a clip on
   * the game ("Wide - Clip 003.mp4", cut from the video on demand), so the chart page tracks
   * and draws it like a Hudl clip and saves the charted play into a folder. Only the plays'
   * fingerprints and details are saved; the video stays on this computer.
   */
  async function addToApp() {
    if (!file || !index) return
    const teamId = snap.teamId
    const userId = snap.session?.user.id ?? null
    if (!demo && (teamId == null || userId == null)) {
      setError('Sign in as a coach to add plays to Scheme HQ.')
      return
    }
    const chosen = rows.map((p, i) => ({ p, n: i + 1 })).filter(({ p }) => p.kept)
    if (chosen.length === 0) return
    setError(null)
    const files: ExportFile[] = []
    for (const { p, n } of chosen) {
      const name = `Wide - Clip ${String(n).padStart(3, '0')}.mp4`
      const { start, end } = p
      const size = (await writeClip(file, index, start, end)).size
      files.push({ name, size, open: () => writeClip(file, index, start, end) })
    }
    try {
      setAdding({ what: 'reading', done: 0, total: files.length })
      const read = await readExport(files, {
        onProgress: ({ done, total }) => setAdding({ what: 'reading', done, total }),
      })
      const name = baseName(file.name)
      let filmId = EXAMPLE_GAME
      if (!demo) {
        const result = await saveImport({
          teamId: teamId!,
          userId: userId!,
          read,
          details: {
            title: opponent.trim()
              ? `${ourName.trim() ? `${ourName.trim()} ` : ''}vs ${opponent.trim()}`
              : name,
            opponent: opponent.trim() || null,
            gameDate: null,
          },
        })
        filmId = result.filmId
        // Store each kept play's clip with the game, so the staff can watch it beside its chart
        // from any computer. Only these short clips go up, never the whole game.
        const saved = await loadSavedClips(filmId)
        const byNumber = new Map(saved.map((c) => [c.playNumber, c.id]))
        let done = 0
        setAdding({ what: 'uploading', done, total: files.length })
        for (const f of files) {
          const n = parseClipName(f.name)?.playNumber
          const clipId = n == null ? undefined : byNumber.get(n)
          if (clipId) {
            try {
              await uploadClipVideo(teamId!, clipId, await f.open())
            } catch (err) {
              // Charting still works from this computer; say the clips aren't stored.
              setError(message(err, 'Couldn’t store the play clips.'))
              break
            }
          }
          setAdding({ what: 'uploading', done: ++done, total: files.length })
        }
      }
      const gameColors = {
        ourName: ourName.trim(),
        ours: ourColor,
        theirName: opponent.trim(),
        theirs: theirColor,
        hashRule,
      }
      saveGameColors(filmId, gameColors)
      // With the game, so the whole staff charts it with the same colours.
      if (!demo) await saveGameColorsRemote(filmId, gameColors).catch(() => {})
      rememberExport({ filmId, name, files, read })
      void navigate(`/chart/${filmId}`)
    } catch (err) {
      setError(message(err, 'Couldn’t add the plays to Scheme HQ.'))
    } finally {
      setAdding(null)
    }
  }

  function saveResults() {
    if (!file || !index) return
    const plays = rows
      .map((r, i) => ({ n: i + 1, result: results.get(r.id) }))
      .filter((x): x is { n: number; result: PlayResult } => x.result != null)
    const json = {
      format: 'scheme-hq-tracking-test',
      version: 1,
      savedAt: new Date().toISOString(),
      video: {
        name: file.name,
        size: file.size,
        duration: index.duration,
        width: index.width,
        height: index.height,
      },
      plays: plays.map(({ n, result }) => ({ n, ...result })),
      marks: marksFile(
        { name: file.name, size: file.size, duration: index.duration },
        rows,
        motion ?? undefined,
      ),
    }
    download(
      new Blob([JSON.stringify(json)], { type: 'application/json' }),
      `${baseName(file.name)} - tracking test.json`,
    )
  }

  async function saveClips(toFolder: boolean) {
    if (!file || !index) return
    const chosen = rows.map((p, i) => ({ p, n: i + 1 })).filter(({ p }) => p.kept)
    if (chosen.length === 0) return
    setError(null)
    const base = baseName(file.name)
    let dir: DirectoryHandle | null = null
    if (toFolder) {
      const picker = pickDirectory()
      if (!picker) return
      try {
        dir = await picker({ mode: 'readwrite' })
      } catch {
        return // Picker closed.
      }
    }
    try {
      for (const [i, { p, n }] of chosen.entries()) {
        setStage({ kind: 'saving', done: i, total: chosen.length })
        const clip = await writeClip(file, index, p.start, p.end)
        if (dir) {
          const handle = await dir.getFileHandle(clipName(base, n), { create: true })
          const w = await handle.createWritable()
          await w.write(clip)
          await w.close()
        } else {
          download(clip, clipName(base, n))
          // Browsers drop downloads fired too close together.
          await new Promise((r) => setTimeout(r, 400))
        }
      }
      setNotice(`Saved ${chosen.length} clip${chosen.length === 1 ? '' : 's'}.`)
    } catch (err) {
      setError(message(err, 'Saving the clips failed.'))
    } finally {
      setStage({ kind: 'ready' })
    }
  }

  function saveMarks() {
    if (!file || !index) return
    const json = marksFile(
      { name: file.name, size: file.size, duration: index.duration },
      rows,
      motion ?? undefined,
    )
    download(
      new Blob([JSON.stringify(json)], { type: 'application/json' }),
      `${baseName(file.name)}.plays.json`,
    )
  }

  const busy = stage.kind === 'indexing' || stage.kind === 'scanning' || stage.kind === 'saving'
  const kept = rows.filter((p) => p.kept).length
  const canPickFolder = pickDirectory() != null

  return (
    <main
      className="mx-auto grid max-w-5xl gap-6 px-4 py-6"
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <header className="grid gap-2">
        <Link
          to="/chart"
          className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" /> Chart from film
        </Link>
        <h1 className="font-display text-2xl font-semibold">Cut a game into plays</h1>
        <p className="text-sm text-muted-foreground">
          Drop a whole-game video and the plays are found for you. Check each one, then save them as
          short clips. The video stays on this computer: nothing is uploaded.
        </p>
      </header>

      {index == null ? (
        <section
          aria-label="Open a game video"
          className={cn(
            'grid gap-4 rounded-xl border border-dashed bg-card p-8 text-center',
            dragging && 'border-primary bg-primary/5',
          )}
        >
          <FileVideo className="mx-auto size-8 text-muted-foreground" />
          <div className="grid gap-1">
            <h2 className="text-base font-semibold">Drop the game video here</h2>
            <p className="text-sm text-muted-foreground">
              MP4 or MOV, any size. Drop a saved marks file with it to pick up where you left off.
            </p>
          </div>
          <div className="flex justify-center">
            <label
              className={cn(
                'inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90',
                busy && 'pointer-events-none opacity-50',
              )}
            >
              <FileVideo className="size-4" /> Choose video
              <input
                type="file"
                accept="video/*,.mp4,.mov,.m4v,.json"
                multiple
                className="sr-only"
                disabled={busy}
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])]
                  e.target.value = ''
                  const v = files.find(isVideo)
                  if (v) void open(v, files.find(isMarks))
                }}
              />
            </label>
          </div>
          {stage.kind === 'indexing' ? (
            <p className="text-sm text-muted-foreground" role="status">
              Opening {stage.name}… {Math.round(stage.fraction * 100)}%
            </p>
          ) : null}
        </section>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}

      {index && src ? (
        <section className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <span>
              {file?.name} · {clock(index.duration)} · {index.width}×{index.height}
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                setIndex(null)
                setFile(null)
                setRows([])
                setMotion(null)
                setNotice(null)
                setStage({ kind: 'idle' })
              }}
            >
              <X className="size-4" /> Open another video
            </Button>
          </div>
          <video
            ref={video}
            src={src}
            controls
            playsInline
            className="w-full rounded-lg bg-muted"
            onTimeUpdate={(e) => onTime(e.currentTarget)}
            onSeeked={(e) => setPlayhead(e.currentTarget.currentTime)}
          />
          {preview ? (
            <div className="grid gap-1.5 rounded-lg border bg-card px-3 py-2">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">
                  Play {rows.findIndex((r) => r.id === preview.id) + 1}
                </span>
                <span className="text-muted-foreground tabular-nums">
                  {clock(Math.max(0, playhead - preview.start))} of{' '}
                  {clock(preview.end - preview.start)}
                </span>
                <span className="grow" />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    const p = rows.find((r) => r.id === preview.id)
                    if (p) watch(p)
                  }}
                >
                  <RotateCcw className="size-4" /> Replay
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setPreviewId(null)}>
                  <X className="size-4" /> Whole game
                </Button>
              </div>
              <input
                type="range"
                aria-label="Position in this play"
                min={preview.start}
                max={preview.end}
                step={0.05}
                value={Math.min(preview.end, Math.max(preview.start, playhead))}
                onChange={(e) => {
                  const v = video.current
                  if (v) v.currentTime = Number(e.target.value)
                }}
              />
            </div>
          ) : null}
          {tracking && file ? (
            <TrackClip
              key={tracking.id}
              file={file}
              index={index}
              play={{
                start: rows.find((r) => r.id === tracking.id)?.start ?? 0,
                end: rows.find((r) => r.id === tracking.id)?.end ?? 0,
                n: tracking.n,
              }}
              onClose={() => setTracking(null)}
              onDone={(result) => {
                setResults((m) => new Map(m).set(tracking.id, result))
                setNotice(
                  `Play ${tracking.n}: ${result.players.held} of ${result.players.seeded} players held, ${result.players.fixes} fixes. Track another, or press Save results.`,
                )
                setTracking(null)
              }}
            />
          ) : null}
          <video ref={still} src={src} muted preload="auto" className="hidden" />

          {stage.kind === 'scanning' ? (
            <div className="grid gap-2 rounded-lg border bg-card px-4 py-3" role="status">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span>Finding the plays… {Math.round(stage.fraction * 100)}%</span>
                <Button variant="ghost" size="sm" onClick={() => abort?.abort()}>
                  Stop
                </Button>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary transition-[width]"
                  style={{ width: `${Math.round(stage.fraction * 100)}%` }}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                This reads the whole game, so it can take a few minutes. You can mark plays by hand
                meanwhile.
              </p>
            </div>
          ) : null}

          {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={markStart} disabled={stage.kind === 'saving'}>
              Mark start <kbd className="ml-1 text-xs text-muted-foreground">I</kbd>
            </Button>
            <Button
              variant="outline"
              onClick={markEnd}
              disabled={stage.kind === 'saving' || markIn == null}
            >
              Mark end <kbd className="ml-1 text-xs text-muted-foreground">O</kbd>
            </Button>
            {markIn != null ? (
              <span className="text-sm text-muted-foreground">Start at {clock(markIn)}</span>
            ) : null}
            <span className="grow" />
            {stage.kind !== 'scanning' && file ? (
              <Button variant="ghost" onClick={() => void findPlays(file, index)} disabled={busy}>
                <RotateCcw className="size-4" /> Find plays again
              </Button>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            Space plays or pauses. Arrow keys step 1 second (5 with Shift). Clips start on the
            nearest keyframe, so each may start a moment early.
          </p>

          {rows.length > 0 ? (
            <div className="grid gap-2 rounded-lg border bg-card px-4 py-3">
              <h2 className="text-base font-semibold">Chart these plays in Scheme HQ</h2>
              <p className="text-sm text-muted-foreground">
                Adds the kept plays to your team as a game and charts every play for you: snap,
                field, players, formation, routes and play type. You check each one and save it into
                a scout pack folder. The jersey colours tell the two teams apart. Each kept
                play&apos;s clip is stored with it so your staff can watch it; the full game video
                stays on this computer.
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="grid gap-1 text-sm">
                  <span className="text-xs text-muted-foreground">Your team</span>
                  <input
                    value={ourName}
                    onChange={(e) => setOurName(e.target.value)}
                    placeholder="e.g. Cedar Canyon"
                    className="h-9 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:focus-ring"
                  />
                </label>
                <label className="grid gap-1 text-sm">
                  <span className="text-xs text-muted-foreground">Your jerseys</span>
                  <input
                    type="color"
                    value={ourColor}
                    onChange={(e) => setOurColor(e.target.value)}
                    aria-label="Your team's jersey colour"
                    className="h-9 w-14 rounded-lg border border-input bg-transparent p-1"
                  />
                </label>
                <label className="grid gap-1 text-sm">
                  <span className="text-xs text-muted-foreground">Opponent</span>
                  <input
                    value={opponent}
                    onChange={(e) => setOpponent(e.target.value)}
                    placeholder="e.g. Mountain Ridge"
                    className="h-9 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:focus-ring"
                  />
                </label>
                <label className="grid gap-1 text-sm">
                  <span className="text-xs text-muted-foreground">Their jerseys</span>
                  <input
                    type="color"
                    value={theirColor}
                    onChange={(e) => setTheirColor(e.target.value)}
                    aria-label="The opponent's jersey colour"
                    className="h-9 w-14 rounded-lg border border-input bg-transparent p-1"
                  />
                </label>
                <label className="grid gap-1 text-sm">
                  <span className="text-xs text-muted-foreground">Hash marks</span>
                  <select
                    value={hashRule}
                    onChange={(e) => setHashRule(e.target.value as HashRule)}
                    className="h-9 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:focus-ring"
                  >
                    <option value="NFHS">High school</option>
                    <option value="NCAA">College</option>
                    <option value="NFL">NFL</option>
                  </select>
                </label>
                <Button
                  onClick={() => void addToApp()}
                  disabled={busy || kept === 0 || adding != null}
                >
                  <ClipboardPen className="size-4" />
                  {adding
                    ? `${adding.what === 'uploading' ? 'Storing clip' : 'Adding play'} ${Math.min(adding.total, adding.done + 1)} of ${adding.total}…`
                    : `Add ${kept} play${kept === 1 ? '' : 's'} and start charting`}
                </Button>
              </div>
              {!demo && snap.ready && snap.session == null ? (
                <p className="text-sm text-muted-foreground">
                  <Link to="/login?next=/chart/cut" className="underline underline-offset-2">
                    Sign in
                  </Link>{' '}
                  first, then drop the game here again.
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">
                Plays{' '}
                <span className="text-muted-foreground">
                  ({kept} of {rows.length} kept)
                </span>
              </h2>
              <div className="flex flex-wrap gap-2">
                <Button onClick={saveResults} disabled={results.size === 0}>
                  <ClipboardCheck className="size-4" /> Save results ({results.size})
                </Button>
                <Button variant="outline" onClick={saveMarks} disabled={rows.length === 0}>
                  <FileJson className="size-4" /> Save marks
                </Button>
                <Button
                  variant="outline"
                  onClick={() => void saveClips(false)}
                  disabled={busy || kept === 0}
                >
                  <Download className="size-4" />
                  {stage.kind === 'saving'
                    ? `Saving ${stage.done + 1} of ${stage.total}…`
                    : `Download ${kept} clip${kept === 1 ? '' : 's'}`}
                </Button>
                {canPickFolder ? (
                  <Button
                    variant="ghost"
                    onClick={() => void saveClips(true)}
                    disabled={busy || kept === 0}
                    title="Pick or make a new folder: Chrome won't save into Desktop, Documents or Downloads themselves."
                  >
                    <FolderDown className="size-4" /> To a new folder
                  </Button>
                ) : null}
              </div>
            </div>
            {rows.length === 0 && stage.kind !== 'scanning' ? (
              <p className="rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
                No plays yet. Pause at the snap and press I, then at the whistle and press O.
              </p>
            ) : (
              <ol className="grid gap-1.5">
                {rows.map((p, i) => {
                  const thumb = thumbs.get(p.id)?.url
                  return (
                    <li
                      key={p.id}
                      className={cn(
                        'flex flex-wrap items-center gap-3 rounded-lg border bg-card px-3 py-2 text-sm',
                        !p.kept && 'opacity-60',
                      )}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Keep play ${i + 1}`}
                        checked={p.kept}
                        onChange={(e) => update(p.id, { kept: e.target.checked })}
                      />
                      <button
                        type="button"
                        aria-label={`Watch play ${i + 1}`}
                        onClick={() => watch(p)}
                        className="relative h-[54px] w-24 shrink-0 overflow-hidden rounded bg-muted"
                      >
                        {thumb ? (
                          <img src={thumb} alt="" className="size-full object-cover" />
                        ) : null}
                        <Play className="absolute inset-0 m-auto size-4 text-primary-foreground drop-shadow" />
                      </button>
                      <div className="grid gap-0.5">
                        <span className="font-medium">
                          Play {i + 1}
                          {p.suggested ? null : (
                            <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                              marked by hand
                            </span>
                          )}
                        </span>
                        <span className="text-muted-foreground tabular-nums">
                          {clock(p.start)} – {clock(p.end)} · {(p.end - p.start).toFixed(1)} s
                        </span>
                        {results.get(p.id) ? (
                          <span className="text-xs text-muted-foreground">
                            Tracked: {results.get(p.id)!.players.held} of{' '}
                            {results.get(p.id)!.players.seeded} held,{' '}
                            {results.get(p.id)!.players.fixes} fixes
                          </span>
                        ) : null}
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy || tracking != null}
                        onClick={() => setTracking({ id: p.id, n: i + 1 })}
                      >
                        <ScanSearch className="size-4" /> Track
                      </Button>
                      <span className="grow" />
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-xs text-muted-foreground">Start</span>
                        <Button variant="ghost" size="sm" onClick={() => nudge(p, 'start', -1)}>
                          −1 s
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => nudge(p, 'start', 1)}>
                          +1 s
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => update(p.id, { start: now() })}
                        >
                          Here
                        </Button>
                        <span className="ml-2 text-xs text-muted-foreground">End</span>
                        <Button variant="ghost" size="sm" onClick={() => nudge(p, 'end', -1)}>
                          −1 s
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => nudge(p, 'end', 1)}>
                          +1 s
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => update(p.id, { end: now() })}
                        >
                          Here
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove play ${i + 1}`}
                          onClick={() => setRows((list) => list.filter((x) => x.id !== p.id))}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    </li>
                  )
                })}
              </ol>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Track follows a play&apos;s players on this computer and counts how often you had to fix
            a dot. Save results writes those numbers and your marks to one small file (no video in
            it). Save marks keeps just your corrected plays, so you can pick up later.
          </p>
        </section>
      ) : null}
    </main>
  )
}
