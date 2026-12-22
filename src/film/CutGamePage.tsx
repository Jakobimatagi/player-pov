import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import { Link } from 'react-router'
import { ArrowLeft, Download, FileVideo, Scissors, Search, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { CutError, readVideoIndex, writeClip, type VideoIndex } from './mp4Cut'
import { scanMotion, segmentPlays, type PlayRange } from './findPlays'

/**
 * Cut a whole-game video into one clip per play, on this computer (/chart/cut).
 *
 * The coach drops the game file (MP4 or MOV, any size), optionally lets the page suggest where
 * each play is, fixes or marks plays by hand with I and O, and downloads the plays as short MP4s.
 * The file is read in pieces and never uploaded; clips are cut on keyframes without re-encoding.
 */

interface Play extends PlayRange {
  id: number
  keep: boolean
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

function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, '')
}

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

let nextId = 1

export function CutGamePage() {
  const [file, setFile] = useState<File | null>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [index, setIndex] = useState<VideoIndex | null>(null)
  const [stage, setStage] = useState<Stage>({ kind: 'idle' })
  const [error, setError] = useState<string | null>(null)
  const [plays, setPlays] = useState<Play[]>([])
  const [markIn, setMarkIn] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const [abort, setAbort] = useState<AbortController | null>(null)
  const video = useRef<HTMLVideoElement>(null)

  useEffect(() => () => void (src && URL.revokeObjectURL(src)), [src])

  async function open(f: File) {
    setError(null)
    setPlays([])
    setMarkIn(null)
    setIndex(null)
    setFile(f)
    setSrc((old) => {
      if (old) URL.revokeObjectURL(old)
      return URL.createObjectURL(f)
    })
    setStage({ kind: 'indexing', name: f.name, fraction: 0 })
    try {
      const idx = await readVideoIndex(f, (fraction) =>
        setStage({ kind: 'indexing', name: f.name, fraction }),
      )
      setIndex(idx)
      setStage({ kind: 'ready' })
    } catch (err) {
      setError(message(err, 'Couldn’t read that video.'))
      setStage({ kind: 'idle' })
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDragging(false)
    const f = [...e.dataTransfer.files].find((x) =>
      /video|\.mp4$|\.mov$|\.m4v$/i.test(x.type || x.name),
    )
    if (f) void open(f)
    else setError('Drop a video file (MP4 or MOV).')
  }

  const now = () => video.current?.currentTime ?? 0

  const addPlay = useCallback((start: number, end: number) => {
    if (!(end - start > 0.3)) return
    setPlays((list) =>
      [...list, { id: nextId++, start, end, keep: true }].sort((a, b) => a.start - b.start),
    )
  }, [])

  const markStart = useCallback(() => setMarkIn(now()), [])
  const markEnd = useCallback(() => {
    const t = now()
    if (markIn != null && t > markIn) {
      addPlay(markIn, t)
      setMarkIn(null)
    }
  }, [markIn, addPlay])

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

  async function findPlays() {
    if (!file || !index) return
    setError(null)
    const controller = new AbortController()
    setAbort(controller)
    setStage({ kind: 'scanning', fraction: 0 })
    try {
      const motion = await scanMotion(file, index, {
        signal: controller.signal,
        onProgress: (fraction) => setStage({ kind: 'scanning', fraction }),
      })
      const found = segmentPlays(motion, index.duration)
      setPlays((list) => {
        // Plays already marked stay; suggestions fill in around them.
        const manual = list
        const merged = [
          ...manual,
          ...found
            .filter((f) => !manual.some((m) => m.start < f.end && f.start < m.end))
            .map((f) => ({ ...f, id: nextId++, keep: true })),
        ]
        return merged.sort((a, b) => a.start - b.start)
      })
      if (found.length === 0) setError('No plays stood out. Mark them by hand with I and O.')
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(message(err, 'Finding plays failed. Mark them by hand with I and O.'))
      }
    } finally {
      setAbort(null)
      setStage({ kind: 'ready' })
    }
  }

  async function saveClips() {
    if (!file || !index) return
    const chosen = plays.filter((p) => p.keep)
    if (chosen.length === 0) return
    setError(null)
    const base = baseName(file.name)
    try {
      for (const [i, p] of chosen.entries()) {
        setStage({ kind: 'saving', done: i, total: chosen.length })
        const clip = await writeClip(file, index, p.start, p.end)
        const n = plays.indexOf(p) + 1
        download(clip, `${base} - Play ${String(n).padStart(3, '0')}.mp4`)
        // Browsers drop downloads fired too close together.
        await new Promise((r) => setTimeout(r, 400))
      }
    } catch (err) {
      setError(message(err, 'Saving the clips failed.'))
    } finally {
      setStage({ kind: 'ready' })
    }
  }

  const update = (id: number, change: Partial<Play>) =>
    setPlays((list) =>
      list
        .map((p) => (p.id === id ? { ...p, ...change } : p))
        .filter((p) => p.end > p.start)
        .sort((a, b) => a.start - b.start),
    )

  const seek = (t: number, play = false) => {
    const v = video.current
    if (!v) return
    v.currentTime = t
    if (play) void v.play()
  }

  const busy = stage.kind === 'indexing' || stage.kind === 'scanning' || stage.kind === 'saving'
  const kept = plays.filter((p) => p.keep).length

  return (
    <main className="mx-auto grid max-w-5xl gap-6 px-4 py-6">
      <header className="grid gap-2">
        <Link
          to="/chart"
          className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" /> Chart from film
        </Link>
        <h1 className="font-display text-2xl font-semibold">Cut a game into plays</h1>
        <p className="text-sm text-muted-foreground">
          Drop a whole-game video. It stays on this computer: nothing is uploaded. Mark each play,
          or let the page suggest them, then download the plays as short clips.
        </p>
      </header>

      {index == null ? (
        <section
          aria-label="Open a game video"
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            'grid gap-4 rounded-xl border border-dashed bg-card p-8 text-center',
            dragging && 'border-primary bg-primary/5',
          )}
        >
          <FileVideo className="mx-auto size-8 text-muted-foreground" />
          <div className="grid gap-1">
            <h2 className="text-base font-semibold">Drop the game video here</h2>
            <p className="text-sm text-muted-foreground">MP4 or MOV, any size.</p>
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
                accept="video/*,.mp4,.mov,.m4v"
                className="sr-only"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void open(f)
                }}
              />
            </label>
          </div>
          {stage.kind === 'indexing' ? (
            <p className="text-sm text-muted-foreground" role="status">
              Reading {stage.name}… {Math.round(stage.fraction * 100)}%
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
                setPlays([])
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
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={markStart} disabled={busy}>
              Mark start <kbd className="ml-1 text-xs text-muted-foreground">I</kbd>
            </Button>
            <Button variant="outline" onClick={markEnd} disabled={busy || markIn == null}>
              Mark end <kbd className="ml-1 text-xs text-muted-foreground">O</kbd>
            </Button>
            {markIn != null ? (
              <span className="text-sm text-muted-foreground">Start at {clock(markIn)}</span>
            ) : null}
            <span className="grow" />
            {stage.kind === 'scanning' ? (
              <>
                <span className="text-sm text-muted-foreground" role="status">
                  Looking for plays… {Math.round(stage.fraction * 100)}%
                </span>
                <Button variant="ghost" onClick={() => abort?.abort()}>
                  Stop
                </Button>
              </>
            ) : (
              <Button variant="outline" onClick={() => void findPlays()} disabled={busy}>
                <Search className="size-4" /> Suggest plays
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Space plays or pauses. Arrow keys step 1 second (5 with Shift). Clips start on the
            nearest keyframe, so each may start a moment early.
          </p>

          <div className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">
                Plays <span className="text-muted-foreground">({plays.length})</span>
              </h2>
              <Button onClick={() => void saveClips()} disabled={busy || kept === 0}>
                <Download className="size-4" />
                {stage.kind === 'saving'
                  ? `Saving ${stage.done + 1} of ${stage.total}…`
                  : `Download ${kept} clip${kept === 1 ? '' : 's'}`}
              </Button>
            </div>
            {plays.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
                No plays yet. Pause at the snap and press I, then at the whistle and press O.
              </p>
            ) : (
              <ol className="grid gap-1">
                {plays.map((p, i) => (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      aria-label={`Download play ${i + 1}`}
                      checked={p.keep}
                      onChange={(e) => update(p.id, { keep: e.target.checked })}
                    />
                    <span className="w-16 font-medium">Play {i + 1}</span>
                    <button
                      type="button"
                      className="tabular-nums underline-offset-2 hover:underline"
                      onClick={() => seek(p.start, true)}
                    >
                      {clock(p.start)} – {clock(p.end)}
                    </button>
                    <span className="text-muted-foreground tabular-nums">
                      {(p.end - p.start).toFixed(1)} s
                    </span>
                    <span className="grow" />
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => update(p.id, { start: now() })}
                    >
                      Start here
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => update(p.id, { end: now() })}>
                      End here
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove play ${i + 1}`}
                      onClick={() => setPlays((list) => list.filter((x) => x.id !== p.id))}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Scissors className="size-3.5" /> Clips are cut on this computer without re-encoding,
            video only.
          </p>
        </section>
      ) : null}
    </main>
  )
}
