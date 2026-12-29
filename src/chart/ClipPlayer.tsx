import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Crosshair, Pause, Play, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { ExportFile } from '../film/exportFiles'
import { PLAYBACK_RATES } from '../playback/rates'
import { playClip, useClipPad } from './clipPad'
import { formatClipTime, orderAngles, snapFromTime, stepFrame, type ChartClip } from './chartClips'

/** What is playing, once its metadata has loaded: the angle, its file and the picture size. */
export interface ClipMedia {
  angle: string
  file: ExportFile
  width: number
  height: number
}

/** Lets the page drive the player (seek to a weak point, read the time at the snap). */
export interface ClipControls {
  seek: (seconds: number) => void
  /** Seek and resolve once that frame is showing (or after a second, whichever is first). */
  seekTo: (seconds: number) => Promise<void>
  pause: () => void
  currentTime: () => number
  /** The picture on screen now, at the video's own size, or null if it can't be read. */
  grabFrame: () => ImageData | null
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) || target.isContentEditable)

/**
 * One clip from the export, played from a local object URL: angle switch, frame steps
 * (`,` and `.`), playback rates and the snap. The video box is a relative container with
 * the video `absolute inset-0 object-contain`, so an overlay drawn over the picture (field
 * calibration, #100) lines up with it.
 */
export function ClipPlayer({
  clip,
  files,
  onSnap,
  snapBusy = false,
  overlay,
  controls,
  onMedia,
  onTime,
  onStepClip,
}: {
  clip: ChartClip
  /** The local file for each angle that the coach's export has. */
  files: ReadonlyMap<string, ExportFile>
  /** Sets (ms) or clears (null) the snap on the clip. */
  onSnap: (snapMs: number | null) => void
  snapBusy?: boolean
  /** Drawn over the picture, sized to the video's own pixels (calibration, seeding, tracks). */
  overlay?: (media: ClipMedia) => ReactNode
  controls?: MutableRefObject<ClipControls | null>
  /** The playing angle and picture size, or null while nothing is loaded. */
  onMedia?: (media: ClipMedia | null) => void
  /** The playhead, in seconds, as it moves. */
  onTime?: (seconds: number) => void
  /** Next (1) or previous (-1) clip in the list, from a controller's bumpers. */
  onStepClip?: (dir: -1 | 1) => void
}) {
  const angles = orderAngles(clip.files.map((f) => f.angle))
  const playable = angles.filter((a) => files.has(a))
  const [angle, setAngle] = useState<string | null>(playable[0] ?? null)
  // The object URL (or why it failed) for the file it was made from.
  const [loaded, setLoaded] = useState<{
    file: ExportFile
    url: string | null
    error: string | null
  } | null>(null)
  const [playError, setPlayError] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [rate, setRate] = useState(1)
  const video = useRef<HTMLVideoElement>(null)
  // Where to put the playhead once the next file has loaded: the snap for a new clip,
  // the same moment when only the angle changed.
  const resumeAt = useRef(clip.snapMs != null ? clip.snapMs / 1000 : 0)

  const file = angle != null ? (files.get(angle) ?? null) : null
  const [media, setMedia] = useState<ClipMedia | null>(null)
  const shownMedia = media != null && media.file === file ? media : null

  const src = loaded != null && loaded.file === file ? loaded.url : null
  const error = playError ?? (loaded != null && loaded.file === file ? loaded.error : null)

  useEffect(() => {
    if (file == null) return
    let url: string | null = null
    let cancelled = false
    file.open().then(
      (blob) => {
        if (cancelled) return
        url = URL.createObjectURL(blob)
        setPlayError(null)
        setLoaded({ file, url, error: null })
      },
      () => {
        if (!cancelled)
          setLoaded({ file, url: null, error: 'Could not open this clip from the export.' })
      },
    )
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [file])

  useEffect(() => {
    if (video.current) video.current.playbackRate = rate
  }, [rate, src])

  const report = useRef({ onMedia, onTime })
  useEffect(() => {
    report.current = { onMedia, onTime }
  })
  useEffect(() => {
    report.current.onMedia?.(shownMedia)
  }, [shownMedia])
  useEffect(() => {
    report.current.onTime?.(time)
  }, [time])

  function seek(seconds: number) {
    const v = video.current
    if (v == null) return
    v.currentTime = seconds
    setTime(seconds)
  }

  function step(dir: -1 | 1) {
    const v = video.current
    if (v == null) return
    v.pause()
    seek(stepFrame(v.currentTime, dir, v.duration))
  }

  function toggle() {
    const v = video.current
    if (v == null) return
    if (v.paused) playClip(v)
    else v.pause()
  }

  useEffect(() => {
    if (controls == null) return
    controls.current = {
      seek: (seconds) => {
        video.current?.pause()
        seek(seconds)
      },
      seekTo: (seconds) =>
        new Promise<void>((resolve) => {
          const v = video.current
          if (v == null) return resolve()
          v.pause()
          if (Math.abs(v.currentTime - seconds) < 1e-3 && v.readyState >= 2) return resolve()
          const done = () => {
            v.removeEventListener('seeked', done)
            clearTimeout(timer)
            resolve()
          }
          const timer = setTimeout(done, 1000)
          v.addEventListener('seeked', done)
          seek(seconds)
        }),
      pause: () => video.current?.pause(),
      currentTime: () => video.current?.currentTime ?? 0,
      grabFrame: () => {
        const v = video.current
        if (v == null || v.videoWidth === 0) return null
        const canvas = document.createElement('canvas')
        canvas.width = v.videoWidth
        canvas.height = v.videoHeight
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (ctx == null) return null
        ctx.drawImage(v, 0, 0)
        return ctx.getImageData(0, 0, canvas.width, canvas.height)
      },
    }
    return () => {
      controls.current = null
    }
  }, [controls])

  function switchAngle(next: string) {
    if (next === angle) return
    resumeAt.current = video.current?.currentTime ?? 0
    setPlaying(false)
    setAngle(next)
  }

  useClipPad({
    video: () => video.current,
    rate,
    setRate,
    toggle,
    step,
    stepClip: onStepClip,
  })

  // Latest handlers for the one window listener.
  const keys = useRef({ step, toggle })
  useEffect(() => {
    keys.current = { step, toggle }
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTyping(event.target) || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === ',') {
        event.preventDefault()
        keys.current.step(-1)
      } else if (event.key === '.') {
        event.preventDefault()
        keys.current.step(1)
      } else if (event.key === 'k' || event.key === 'K') {
        event.preventDefault()
        keys.current.toggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const snapSeconds = clip.snapMs != null ? clip.snapMs / 1000 : null
  const length = duration || clip.endMs / 1000

  return (
    <div className="grid min-w-0 gap-3">
      {angles.length > 1 ? (
        <div role="group" aria-label="Camera angle" className="flex flex-wrap gap-1.5">
          {angles.map((a) => (
            <Button
              key={a}
              type="button"
              size="sm"
              variant={a === angle ? 'default' : 'outline'}
              aria-pressed={a === angle}
              disabled={!files.has(a)}
              title={files.has(a) ? undefined : 'Not in the export you opened'}
              onClick={() => switchAngle(a)}
            >
              {a}
            </Button>
          ))}
        </div>
      ) : null}

      <div
        className="relative aspect-video w-full overflow-hidden rounded-xl bg-black"
        data-testid="clip-box"
      >
        {src ? (
          <video
            key={src}
            ref={video}
            src={src}
            className="absolute inset-0 size-full object-contain"
            playsInline
            preload="auto"
            aria-label={`Play ${clip.playNumber ?? ''} · ${angle ?? ''}`}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget
              setDuration(Number.isFinite(v.duration) ? v.duration : 0)
              if (file != null && angle != null)
                setMedia({ angle, file, width: v.videoWidth, height: v.videoHeight })
              v.playbackRate = rate
              const at = Math.min(resumeAt.current, v.duration || resumeAt.current)
              v.currentTime = at
              setTime(at)
            }}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onSeeked={(e) => setTime(e.currentTarget.currentTime)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onError={() =>
              setPlayError(
                'This browser cannot play this clip. Hudl exports MP4 (H.264), which it should.',
              )
            }
          />
        ) : (
          <p className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-muted-foreground">
            {error ?? (file == null ? 'This angle is not in the export you opened.' : 'Opening…')}
          </p>
        )}
        {src && shownMedia && overlay ? overlay(shownMedia) : null}
      </div>
      {error && src ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <div className="grid gap-2">
        <div className="relative">
          <input
            type="range"
            aria-label="Playhead"
            min={0}
            max={length || 1}
            step={0.001}
            value={Math.min(time, length || 1)}
            disabled={!src}
            onChange={(e) => {
              video.current?.pause()
              seek(Number(e.target.value))
            }}
            className="w-full accent-primary"
          />
          {snapSeconds != null && length > 0 ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-0 h-full w-0.5 rounded bg-primary"
              style={{ left: `${Math.min(100, (snapSeconds / length) * 100)}%` }}
            />
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            aria-label="Back one frame (,)"
            title="Back one frame (,)"
            disabled={!src}
            onClick={() => step(-1)}
          >
            <ChevronLeft />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            aria-label={playing ? 'Pause (K)' : 'Play (K)'}
            title={playing ? 'Pause (K)' : 'Play (K)'}
            disabled={!src}
            onClick={toggle}
          >
            {playing ? <Pause /> : <Play />}
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            aria-label="Forward one frame (.)"
            title="Forward one frame (.)"
            disabled={!src}
            onClick={() => step(1)}
          >
            <ChevronRight />
          </Button>
          <span className="min-w-[7.5rem] px-1 text-sm text-muted-foreground tabular-nums">
            {formatClipTime(time)} / {formatClipTime(length)}
          </span>
          <div role="group" aria-label="Playback speed" className="flex flex-wrap gap-1">
            {PLAYBACK_RATES.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={r === rate}
                onClick={() => setRate(r)}
                className={cn(
                  'h-7 rounded-md border px-2 text-xs font-medium tabular-nums',
                  r === rate
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-control bg-background hover:bg-muted',
                )}
              >
                {r}×
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!src || snapBusy}
            onClick={() => onSnap(snapFromTime(clip, video.current?.currentTime ?? time))}
          >
            <Crosshair /> Set snap
          </Button>
          {snapSeconds != null ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!src}
                onClick={() => {
                  video.current?.pause()
                  seek(snapSeconds)
                }}
              >
                <Undo2 /> Go to snap
              </Button>
              <span className="text-sm text-muted-foreground tabular-nums">
                Snap at {formatClipTime(snapSeconds)}
              </span>
              <button
                type="button"
                className="text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                disabled={snapBusy}
                onClick={() => onSnap(null)}
              >
                Clear
              </button>
            </>
          ) : (
            <span className="text-sm text-muted-foreground">
              Step to the frame the ball moves, then set the snap.
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Keys: <kbd>,</kbd> and <kbd>.</kbd> step a frame, <kbd>K</kbd> plays and pauses.
        </p>
      </div>
    </div>
  )
}
