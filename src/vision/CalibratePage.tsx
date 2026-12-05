/**
 * /dev/calibrate: try field calibration on a clip from this computer (issue #100). Nothing is
 * uploaded; the clip plays from an object URL. The chart page (#99) will host the same overlay
 * and model per clip; until it lands this page is where calibration can be checked on real film.
 */
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { ChevronLeft, ChevronRight, Crosshair, Pause, Play, Plus, RotateCcw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { fieldConfig, type HashRule } from '../field/fieldConfig'
import { PLAYBACK_RATES } from '../playback/rates'
import type { Point } from './calibrate'
import { CalibrationOverlay } from './CalibrationOverlay'
import {
  GUIDED_IDS,
  addPoint,
  describeFieldPoint,
  initialCalibration,
  placePoint,
  removePoint,
  resetTaps,
  selectPoint,
  setLines,
  solve,
  type YardLinePick,
} from './calibrationModel'
import { landmarkLabel, type Across, type Half, type Landmark } from './fieldGrid'

/** Hudl exports are 29.97 or 30 fps; a 1/30 s step lands on the next frame either way. */
const FRAME_STEP = 1 / 30
const YARD_LINES = Array.from({ length: 11 }, (_, i) => i * 5)
const ACROSS: Across[] = ['near-hash', 'far-hash', 'near-sideline', 'far-sideline']

const SELECT =
  'h-8 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:focus-ring dark:bg-control/30'

function stepVideo(v: HTMLVideoElement | null, dir: -1 | 1) {
  if (!v) return
  v.pause()
  v.currentTime = Math.min(Math.max(0, v.currentTime + dir * FRAME_STEP), v.duration || 0)
}

function togglePlayback(v: HTMLVideoElement | null) {
  if (!v) return
  if (v.paused) void v.play()
  else v.pause()
}

function formatTime(t: number): string {
  const m = Math.floor(t / 60)
  const s = t - m * 60
  return `${m}:${s.toFixed(2).padStart(5, '0')}`
}

function YardLineInput({
  label,
  value,
  onChange,
}: {
  label: string
  value: YardLinePick
  onChange: (v: YardLinePick) => void
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="w-14 text-muted-foreground">{label}</span>
      <select
        className={SELECT}
        aria-label={`${label} half`}
        value={value.half}
        disabled={value.yardLine === 50}
        onChange={(e) => onChange({ ...value, half: e.target.value as Half })}
      >
        <option value="left">left</option>
        <option value="right">right</option>
      </select>
      <select
        className={SELECT}
        aria-label={`${label} yard line`}
        value={value.yardLine}
        onChange={(e) => onChange({ ...value, yardLine: Number(e.target.value) })}
      >
        {YARD_LINES.map((n) => (
          <option key={n} value={n}>
            {n === 0 ? 'goal line' : n}
          </option>
        ))}
      </select>
    </label>
  )
}

export function CalibratePage() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [src, setSrc] = useState<{ url: string; name: string } | null>(null)
  const [frame, setFrame] = useState<{ width: number; height: number } | null>(null)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState(1)
  const [hashRule, setHashRule] = useState<HashRule>('NFHS')
  const [cal, setCal] = useState(() => initialCalibration())
  const [showGrid, setShowGrid] = useState(true)
  const [hover, setHover] = useState<Point | null>(null)
  const [extra, setExtra] = useState<Landmark>({
    yardLine: 45,
    half: 'left',
    across: 'near-sideline',
  })

  const cfg = useMemo(() => fieldConfig(hashRule), [hashRule])
  const solved = useMemo(() => solve(cal, cfg), [cal, cfg])

  useEffect(() => () => (src ? URL.revokeObjectURL(src.url) : undefined), [src])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('input, select, textarea')) return
      if (e.key === ',' || e.key === '.') {
        e.preventDefault()
        stepVideo(videoRef.current, e.key === ',' ? -1 : 1)
      } else if (e.key === ' ') {
        e.preventDefault()
        togglePlayback(videoRef.current)
      } else if (e.key === 'Escape') {
        setCal((c) => selectPoint(c, null))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function openFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setSrc({ url: URL.createObjectURL(file), name: file.name })
    setFrame(null)
    setTime(0)
    setPlaying(false)
    // A new clip has its own camera: keep the yard lines, drop the taps.
    setCal((c) => resetTaps(c))
    e.target.value = ''
  }

  const step = (dir: -1 | 1) => stepVideo(videoRef.current, dir)
  const togglePlay = () => togglePlayback(videoRef.current)

  function changeRate(r: number) {
    setRate(r)
    if (videoRef.current) videoRef.current.playbackRate = r
  }

  const activeIndex = cal.points.findIndex((p) => p.id === cal.activeId)
  const active = activeIndex >= 0 ? cal.points[activeIndex] : null

  return (
    <main className="mx-auto flex min-h-svh max-w-7xl flex-col gap-4 p-4 text-foreground">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold">Field calibration</h1>
          <p className="text-sm text-muted-foreground">
            Open a Wide clip, find the snap, then tap where two yard lines cross the hashes. The
            clip stays on this computer.
          </p>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-input px-3 py-1.5 text-sm hover:bg-muted">
          <input
            type="file"
            accept="video/*,.mp4,.mov,.m4v"
            className="sr-only"
            data-testid="calibrate-file"
            onChange={openFile}
          />
          {src ? 'Open another clip' : 'Open a clip'}
        </label>
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="flex min-w-0 flex-col gap-2">
          <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-border bg-card">
            {src ? (
              <video
                ref={videoRef}
                src={src.url}
                className="absolute inset-0 h-full w-full object-contain"
                playsInline
                muted
                preload="auto"
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget
                  setFrame({ width: v.videoWidth, height: v.videoHeight })
                  setDuration(v.duration)
                  v.playbackRate = rate
                }}
                onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
                onSeeked={(e) => setTime(e.currentTarget.currentTime)}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
              />
            ) : (
              <div className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">
                No clip open
              </div>
            )}
            {frame && (
              <CalibrationOverlay
                frame={frame}
                cfg={cfg}
                calibration={cal}
                solved={solved}
                showGrid={showGrid}
                onPlace={(id, p) => setCal((c) => placePoint(c, id, p))}
                onSelect={(id) => setCal((c) => selectPoint(c, id))}
                onHover={setHover}
              />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Previous frame (,)"
              onClick={() => step(-1)}
              disabled={!src}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={playing ? 'Pause' : 'Play'}
              onClick={togglePlay}
              disabled={!src}
            >
              {playing ? <Pause /> : <Play />}
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Next frame (.)"
              onClick={() => step(1)}
              disabled={!src}
            >
              <ChevronRight />
            </Button>
            <span className="font-mono tabular-nums text-muted-foreground" data-testid="time">
              {formatTime(time)} / {formatTime(duration)}
            </span>
            <div className="ml-auto flex gap-1" role="group" aria-label="Playback rate">
              {PLAYBACK_RATES.map((r) => (
                <Button
                  key={r}
                  size="xs"
                  variant={r === rate ? 'secondary' : 'ghost'}
                  aria-pressed={r === rate}
                  onClick={() => changeRate(r)}
                >
                  {r}×
                </Button>
              ))}
            </div>
          </div>
          <p className="min-h-5 text-sm text-muted-foreground" data-testid="hover-readout">
            {hover ? describeFieldPoint(hover) : src ? 'Frame step with , and .' : ''}
          </p>
        </section>

        <aside className="flex flex-col gap-4">
          <section className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold">Field</h2>
            <label className="flex items-center gap-2 text-sm">
              <span className="w-14 text-muted-foreground">Hashes</span>
              <select
                className={SELECT}
                value={hashRule}
                onChange={(e) => setHashRule(e.target.value as HashRule)}
              >
                <option value="NFHS">High school</option>
                <option value="NCAA">College</option>
              </select>
            </label>
            <YardLineInput
              label="Line 1"
              value={cal.lineA}
              onChange={(v) => setCal((c) => setLines(c, v, c.lineB))}
            />
            <YardLineInput
              label="Line 2"
              value={cal.lineB}
              onChange={(v) => setCal((c) => setLines(c, c.lineA, v))}
            />
            <p className="text-xs text-muted-foreground">
              Left and right are as you see them on screen. Near is the hash closer to the camera.
            </p>
          </section>

          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Points</h2>
              <Button variant="ghost" size="xs" onClick={() => setCal((c) => resetTaps(c))}>
                <RotateCcw /> Clear taps
              </Button>
            </div>
            <p className="text-sm" data-testid="calibrate-prompt">
              {active
                ? active.image
                  ? `Drag point ${activeIndex + 1} to nudge it, or tap to move it.`
                  : `Tap ${landmarkLabel(active.landmark)}.`
                : 'Select a point to move it.'}
            </p>
            <ol className="flex flex-col gap-1" data-testid="calibrate-points">
              {cal.points.map((point, i) => {
                const err = solved.status === 'ok' ? solved.residual[point.id] : undefined
                return (
                  <li key={point.id}>
                    <div
                      className={cn(
                        'flex items-center gap-2 rounded-lg border px-2 py-1 text-sm',
                        point.id === cal.activeId
                          ? 'border-primary bg-primary/10'
                          : 'border-border',
                      )}
                    >
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        onClick={() => setCal((c) => selectPoint(c, point.id))}
                      >
                        <span className="w-4 text-right font-mono text-muted-foreground">
                          {i + 1}
                        </span>
                        <span className="truncate">{landmarkLabel(point.landmark)}</span>
                      </button>
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">
                        {point.image == null
                          ? 'not set'
                          : err != null
                            ? `${err.toFixed(2)} yd`
                            : 'set'}
                      </span>
                      {(point.image != null ||
                        !(GUIDED_IDS as readonly string[]).includes(point.id)) && (
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Remove point ${i + 1}`}
                          onClick={() => setCal((c) => removePoint(c, point.id))}
                        >
                          <X />
                        </Button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ol>
            <div className="flex flex-wrap items-center gap-1">
              <select
                className={SELECT}
                aria-label="Extra point half"
                value={extra.half}
                onChange={(e) => setExtra({ ...extra, half: e.target.value as Half })}
              >
                <option value="left">left</option>
                <option value="right">right</option>
              </select>
              <select
                className={SELECT}
                aria-label="Extra point yard line"
                value={extra.yardLine}
                onChange={(e) => setExtra({ ...extra, yardLine: Number(e.target.value) })}
              >
                {YARD_LINES.map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? 'goal' : n}
                  </option>
                ))}
              </select>
              <select
                className={SELECT}
                aria-label="Extra point across"
                value={extra.across}
                onChange={(e) => setExtra({ ...extra, across: e.target.value as Across })}
              >
                {ACROSS.map((a) => (
                  <option key={a} value={a}>
                    {a.replace('-', ' ')}
                  </option>
                ))}
              </select>
              <Button variant="outline" size="sm" onClick={() => setCal((c) => addPoint(c, extra))}>
                <Plus /> Add
              </Button>
            </div>
          </section>

          <section className="flex flex-col gap-2" data-testid="calibrate-status">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Fit</h2>
              <label className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={showGrid}
                  onChange={(e) => setShowGrid(e.target.checked)}
                />
                Show grid
              </label>
            </div>
            {solved.status === 'waiting' && (
              <p className="text-sm text-muted-foreground">
                {solved.placed} of {solved.needed} points set.
              </p>
            )}
            {solved.status === 'error' && (
              <p className="text-sm text-destructive">{solved.message}</p>
            )}
            {solved.status === 'ok' && (
              <>
                <p className="flex items-center gap-1.5 text-sm">
                  <Crosshair className="size-4 text-success" />
                  Calibrated. Check the drawn lines sit on the painted ones; nudge a point if not.
                </p>
                {cal.points.filter((p) => p.image).length > 4 && (
                  <p className="text-xs text-muted-foreground">
                    Worst point is off by {solved.maxResidual.toFixed(2)} yd.
                  </p>
                )}
                <pre
                  className="overflow-x-auto rounded-lg bg-muted p-2 font-mono text-xs"
                  data-testid="homography"
                >
                  {[0, 3, 6]
                    .map((r) =>
                      solved.H.slice(r, r + 3)
                        .map((v) => v.toPrecision(5).padStart(11))
                        .join(' '),
                    )
                    .join('\n')}
                </pre>
              </>
            )}
            {src && <p className="truncate text-xs text-muted-foreground">{src.name}</p>}
          </section>
        </aside>
      </div>
    </main>
  )
}
