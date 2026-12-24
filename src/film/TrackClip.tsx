import { useEffect, useMemo, useRef, useState } from 'react'
import { Crosshair, Flag, Loader2, Play, RotateCcw, ScanSearch, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { fieldConfig, type HashRule } from '../field/fieldConfig'
import { FIELD_LENGTH, FIELD_WIDTH } from '../play/coords'
import { project, type Mat3, type Point } from '../vision/calibrate'
import { CalibrationOverlay } from '../vision/CalibrationOverlay'
import {
  initialCalibration,
  placePoint,
  resetTaps,
  selectPoint,
  setLines,
  solve,
  type YardLinePick,
} from '../vision/calibrationModel'
import type { Detector } from '../vision/detector'
import { FieldFollower, type FieldFit } from '../vision/fieldFollow'
import { FieldMarkersOverlay, type FieldMarker } from '../vision/FieldMarkersOverlay'
import { landmarkLabel, type Half } from '../vision/fieldGrid'
import { snapToPaint } from '../vision/lineSnap'
import { track, type FrameDetections, type SeedPlayer, type TrackResult } from '../vision/track'
import { trackMarkers } from '../chart/trackPlay'
import { writeClip, type VideoIndex } from './mp4Cut'
import {
  fullSizeH,
  homographyAt,
  jerseyColor,
  playResult,
  scaledH,
  seedsFromSnap,
  type Fix,
  type PlayResult,
} from './trackTest'

/**
 * Track one play cut from a whole game, on this computer (the one-week tracking test).
 *
 * 1. Snap: scrub to the snap and say so.
 * 2. Field: tap two yard lines where they cross the hashes.
 * 3. Track: every frame from the snap is fitted to the field and run through the detector; the
 *    players found at the snap are followed twice, with the per-frame fit and with the snap fit
 *    alone (the old way), so the two can be compared on the same film.
 * 4. Review: dots over the film and on a 2D field. Drag a dot that left its player (each drag is
 *    a fix), and mark a frame where the drawn lines leave the paint.
 */

const FIT_WIDTH = 960
const SAMPLE_FPS = 10
const YARD_LINES = Array.from({ length: 11 }, (_, i) => i * 5)
const SELECT =
  'h-8 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:focus-ring dark:bg-control/30'

type Step = 'loading' | 'snap' | 'calibrate' | 'running' | 'review'

interface Run {
  times: number[]
  fullH: Mat3[]
  fits: FieldFit[]
  fitMs: number
  perFrame: TrackResult
  snapOnly: TrackResult
}

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback)

function lastAtOrBefore(times: readonly number[], t: number): number {
  let i = -1
  while (i + 1 < times.length && times[i + 1]! <= t + 1e-6) i++
  return i
}

function LinePicker(props: {
  label: string
  value: YardLinePick
  onChange: (v: YardLinePick) => void
}) {
  const { label, value, onChange } = props
  return (
    <label className="flex items-center gap-1.5 text-xs">
      <span className="w-12 text-muted-foreground">{label}</span>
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

/** A plain top-down field with the dots, zoomed to where the players are. */
function YardView({ markers }: { markers: readonly FieldMarker[] }) {
  const pts = markers.map((m) => m.at)
  const minX = Math.max(0, Math.min(...pts.map((p) => p.x), 60) - 8)
  const maxX = Math.min(FIELD_LENGTH, Math.max(...pts.map((p) => p.x), 60) + 8)
  const width = Math.max(30, maxX - minX)
  return (
    <svg
      viewBox={`${minX} 0 ${width} ${FIELD_WIDTH}`}
      className="w-full rounded-lg border bg-card"
      role="img"
      aria-label="Players on the field from above"
    >
      <rect x={0} y={0} width={FIELD_LENGTH} height={FIELD_WIDTH} fill="var(--muted)" />
      {Array.from({ length: 21 }, (_, i) => 10 + i * 5).map((x) => (
        <line
          key={x}
          x1={x}
          x2={x}
          y1={0}
          y2={FIELD_WIDTH}
          stroke="var(--border)"
          strokeWidth={x % 10 === 0 ? 0.25 : 0.12}
        />
      ))}
      {markers.map((m) => (
        <circle
          key={m.id}
          // Field y = 0 is the near sideline; draw it at the bottom, as the camera sees it.
          cx={m.at.x}
          cy={FIELD_WIDTH - m.at.y}
          r={0.8}
          fill={m.tone === 'offense' ? 'var(--primary)' : 'var(--info)'}
          opacity={m.faint ? 0.4 : 1}
        />
      ))}
    </svg>
  )
}

export function TrackClip({
  file,
  index,
  play,
  onDone,
  onClose,
}: {
  file: Blob
  index: VideoIndex
  play: { start: number; end: number; n: number }
  onDone: (result: PlayResult) => void
  onClose: () => void
}) {
  const [step, setStep] = useState<Step>('loading')
  const [src, setSrc] = useState<string | null>(null)
  const [clip, setClip] = useState<Blob | null>(null)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [hashRule, setHashRule] = useState<HashRule>('NFHS')
  const [cal, setCal] = useState(() => initialCalibration())
  const [snapT, setSnapT] = useState<number | null>(null)
  const [snapH, setSnapH] = useState<Mat3 | null>(null)
  const [progress, setProgress] = useState(0)
  const [run, setRun] = useState<Run | null>(null)
  const [time, setTime] = useState(0)
  const [compare, setCompare] = useState(false)
  const [fixes, setFixes] = useState<Fix[]>([])
  const [moved, setMoved] = useState<Map<string, Point>>(new Map())
  const [markedOff, setMarkedOff] = useState<Set<number>>(new Set())
  const [abort, setAbort] = useState<AbortController | null>(null)
  const video = useRef<HTMLVideoElement>(null)
  const snapImage = useRef<ImageData | null>(null)
  const cfg = useMemo(() => fieldConfig(hashRule), [hashRule])
  const solved = useMemo(() => solve(cal, cfg), [cal, cfg])

  // Cut the play into its own small clip.
  useEffect(() => {
    let cancelled = false
    let url: string | null = null
    writeClip(file, index, play.start, play.end).then(
      (blob) => {
        if (cancelled) return
        url = URL.createObjectURL(blob)
        setClip(blob)
        setSrc(url)
        setStep('snap')
      },
      (err: unknown) => setError(message(err, 'Couldn’t cut this play.')),
    )
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [file, index, play.start, play.end])

  useEffect(() => () => abort?.abort(), [abort])

  function grabFrame(): ImageData | null {
    const v = video.current
    if (!v || v.videoWidth === 0) return null
    const c = document.createElement('canvas')
    c.width = v.videoWidth
    c.height = v.videoHeight
    const ctx = c.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(v, 0, 0)
    return ctx.getImageData(0, 0, c.width, c.height)
  }

  function markSnap() {
    const v = video.current
    if (!v) return
    v.pause()
    setSnapT(v.currentTime)
    snapImage.current = grabFrame()
    setCal((c) => resetTaps(c))
    setStep('calibrate')
  }

  function placeCalPoint(id: string, p: Point) {
    const placed = cal.points.find((q) => q.id === id)?.image != null
    const img = snapImage.current
    const snapped = !placed && img ? snapToPaint(img, p) : null
    setCal((c) => placePoint(c, id, snapped?.point ?? p))
  }

  async function runTracking(H0: Mat3) {
    if (!clip || snapT == null) return
    setSnapH(H0)
    setError(null)
    setStep('running')
    setProgress(0)
    const controller = new AbortController()
    setAbort(controller)
    let detector: Detector | null = null
    try {
      const [{ createDetector }, { sampleFrames }] = await Promise.all([
        import('../vision/detector'),
        import('../vision/decode'),
      ])
      detector = createDetector()
      await detector.init()
      const times: number[] = []
      const fullH: Mat3[] = []
      const fits: FieldFit[] = []
      const frames: FrameDetections[] = []
      let fitMs = 0
      let follower: FieldFollower | null = null
      let s = 1
      let canvas: OffscreenCanvas | null = null
      const end = play.end - play.start || 1
      let snapImg: ImageData | null = null
      for await (const sampled of sampleFrames(clip, {
        fps: SAMPLE_FPS,
        signal: controller.signal,
      })) {
        if (sampled.t < snapT - 0.06) {
          sampled.frame.close()
          continue
        }
        // A smaller copy for the field fit (it's sampled along lines, so full size isn't needed).
        s = Math.min(1, FIT_WIDTH / sampled.width)
        const w = Math.round(sampled.width * s)
        const h = Math.round(sampled.height * s)
        if (!canvas) canvas = new OffscreenCanvas(w, h)
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!
        ctx.drawImage(sampled.frame, 0, 0, w, h)
        const img = ctx.getImageData(0, 0, w, h)
        let fit: FieldFit
        const t0 = performance.now()
        if (!follower) {
          follower = new FieldFollower(scaledH(H0, s), { cfg })
          fit = {
            H: scaledH(H0, s),
            ok: true,
            lines: 0,
            ticks: 0,
            inliers: 0,
            found: 0,
            rmsPx: NaN,
          }
          snapImg = img
        } else {
          fit = follower.next(img)
        }
        fitMs += performance.now() - t0
        fits.push(fit)
        times.push(sampled.t)
        fullH.push(fullSizeH(fit.H, s))
        const { result } = await detector.detect(sampled.frame, {
          frameIndex: sampled.index,
          t: sampled.t,
        })
        frames.push({ t: result.t, detections: result.detections })
        setProgress(Math.min(1, (sampled.t - snapT) / Math.max(0.1, end - snapT)))
      }
      if (frames.length === 0) throw new Error('No frames were read after the snap.')
      const first = frames[0]!
      const colorImg = snapImg
      const seeds: SeedPlayer[] = seedsFromSnap(H0, first, (box) =>
        colorImg
          ? jerseyColor(colorImg, { x: box.x * s, y: box.y * s, w: box.w * s, h: box.h * s })
          : null,
      )
      if (seeds.length < 4) {
        throw new Error(`Only ${seeds.length} players were found at the snap. Try another play.`)
      }
      const perFrame = track((_f, i) => fullH[i]!, seeds, frames, { snapT: first.t })
      const snapOnly = track(H0, seeds, frames, { snapT: first.t })
      setRun({ times, fullH, fits, fitMs, perFrame, snapOnly })
      setFixes([])
      setMoved(new Map())
      setMarkedOff(new Set())
      setStep('review')
      if (video.current) video.current.currentTime = snapT
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(message(err, 'Tracking failed.'))
      }
      setStep('calibrate')
    } finally {
      detector?.terminate()
      setAbort(null)
    }
  }

  const currentH = run ? homographyAt(run.times, run.fullH, time) : snapH
  const shownH = compare ? snapH : currentH
  const frameIdx = run ? lastAtOrBefore(run.times, time) : -1
  const markers: FieldMarker[] = useMemo(() => {
    if (!run) return []
    const base = trackMarkers(compare ? run.snapOnly : run.perFrame, time)
    return base.map((m) => ({ ...m, label: '', at: moved.get(`${m.id}@${frameIdx}`) ?? m.at }))
  }, [run, compare, time, moved, frameIdx])

  function onMove(id: string, at: Point) {
    if (!run || compare) return
    const before = markers.find((m) => m.id === id)?.at
    setMoved((m) => new Map(m).set(`${id}@${frameIdx}`, at))
    setFixes((list) => {
      // One fix per dot per frame, however far it's dragged.
      const rest = list.filter((f) => !(f.id === id && Math.abs(f.t - time) < 0.05))
      const was = list.find((f) => f.id === id && Math.abs(f.t - time) < 0.05)
      const yards = before ? Math.hypot(at.x - before.x, at.y - before.y) : 0
      return [...rest, { id, t: time, yards: Math.max(yards, was?.yards ?? 0) }]
    })
  }

  function finish() {
    if (!run || snapT == null) return
    onDone(
      playResult({
        play: { start: play.start, end: play.end },
        snapT,
        fits: run.fits,
        fitMs: run.fitMs,
        perFrame: run.perFrame,
        snapOnly: run.snapOnly,
        fixes,
        markedOff: markedOff.size,
      }),
    )
  }

  const anchor = useMemo(
    () =>
      shownH && size
        ? project(shownH, { x: size.width / 2, y: size.height * 0.85 })
        : { x: 60, y: 26 },
    [shownH, size],
  )
  const okFrames = run ? run.fits.filter((f) => f.ok).length : 0
  const fixedIds = new Set(fixes.map((f) => f.id))

  return (
    <section
      className="grid gap-3 rounded-xl border bg-card p-4"
      aria-label={`Track play ${play.n}`}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Track play {play.n}</h2>
        <Button variant="ghost" size="sm" onClick={onClose}>
          <X className="size-4" /> Close
        </Button>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {step === 'loading' && !error ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Cutting the play…
        </p>
      ) : null}

      {src ? (
        <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-muted">
          <video
            ref={video}
            src={src}
            controls={step !== 'calibrate'}
            playsInline
            muted
            className="absolute inset-0 size-full object-contain"
            onLoadedMetadata={(e) =>
              setSize({ width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight })
            }
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onSeeked={(e) => setTime(e.currentTarget.currentTime)}
          />
          {size && step === 'calibrate' ? (
            <CalibrationOverlay
              frame={size}
              cfg={cfg}
              calibration={cal}
              solved={solved}
              showGrid
              onPlace={placeCalPoint}
              onSelect={(id) => setCal((c) => selectPoint(c, id))}
            />
          ) : null}
          {size && step === 'review' && shownH ? (
            <FieldMarkersOverlay
              frame={size}
              H={shownH}
              anchor={anchor}
              markers={markers}
              grid={cfg}
              draggable={!compare}
              onMove={onMove}
            />
          ) : null}
        </div>
      ) : null}

      {step === 'snap' ? (
        <div className="grid gap-2">
          <p className="text-sm">Pause on the snap, then press the button.</p>
          <div>
            <Button onClick={markSnap}>
              <Play className="size-4" /> This is the snap
            </Button>
          </div>
        </div>
      ) : null}

      {step === 'calibrate' ? (
        <div className="grid gap-2">
          <p className="text-sm">
            {(() => {
              const active = cal.points.find((p) => p.id === cal.activeId)
              if (active && !active.image) return `Tap ${landmarkLabel(active.landmark)}.`
              return solved.status === 'ok'
                ? 'Check the drawn lines sit on the painted ones, then start.'
                : 'Drag a point to nudge it.'
            })()}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <LinePicker
              label="Line 1"
              value={cal.lineA}
              onChange={(v) => setCal((c) => setLines(c, v, c.lineB))}
            />
            <LinePicker
              label="Line 2"
              value={cal.lineB}
              onChange={(v) => setCal((c) => setLines(c, c.lineA, v))}
            />
            <label className="flex items-center gap-1.5 text-xs">
              <span className="text-muted-foreground">Hashes</span>
              <select
                className={SELECT}
                value={hashRule}
                onChange={(e) => setHashRule(e.target.value as HashRule)}
              >
                <option value="NFHS">High school</option>
                <option value="NCAA">College</option>
              </select>
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            Left and right as seen on screen; near is the hash closer to the camera. Pick lines away
            from the ball.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={solved.status !== 'ok'}
              onClick={() => solved.status === 'ok' && void runTracking(solved.H)}
            >
              <ScanSearch className="size-4" /> Track this play
            </Button>
            <Button variant="outline" onClick={() => setCal((c) => resetTaps(c))}>
              <RotateCcw className="size-4" /> Clear taps
            </Button>
            <Button variant="ghost" onClick={() => setStep('snap')}>
              Pick the snap again
            </Button>
          </div>
        </div>
      ) : null}

      {step === 'running' ? (
        <div className="grid gap-2" role="status">
          <div className="flex items-center justify-between text-sm">
            <span className="flex items-center gap-2">
              <Loader2 className="size-4 animate-spin" /> Following the field and the players…{' '}
              {Math.round(progress * 100)}%
            </span>
            <Button variant="ghost" size="sm" onClick={() => abort?.abort()}>
              Stop
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            The first time, the player detector (about 36 MB) downloads once.
          </p>
        </div>
      ) : null}

      {step === 'review' && run ? (
        <div className="grid gap-3">
          <YardView markers={markers} />
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Button
              variant={compare ? 'outline' : 'default'}
              size="sm"
              onClick={() => setCompare(false)}
            >
              New: field followed every frame
            </Button>
            <Button
              variant={compare ? 'default' : 'outline'}
              size="sm"
              onClick={() => setCompare(true)}
            >
              Old: snap fit only
            </Button>
            <span className="grow" />
            <Button
              variant="outline"
              size="sm"
              disabled={compare || frameIdx < 0}
              onClick={() => setMarkedOff((s) => new Set(s).add(frameIdx))}
            >
              <Flag className="size-4" /> Lines off the paint here
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Play it through. If a dot leaves its player, pause and drag it back onto him: each drag
            counts as a fix. If the faint field lines slide off the painted ones, press Lines off
            the paint here.
          </p>
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <div className="rounded-lg border px-3 py-2">
              <dt className="text-xs text-muted-foreground">Players at the snap</dt>
              <dd className="font-semibold">{run.perFrame.players.length}</dd>
            </div>
            <div className="rounded-lg border px-3 py-2">
              <dt className="text-xs text-muted-foreground">Held (no fixes)</dt>
              <dd className="font-semibold">
                {run.perFrame.players.filter((p) => !fixedIds.has(p.id)).length}
              </dd>
            </div>
            <div className="rounded-lg border px-3 py-2">
              <dt className="text-xs text-muted-foreground">Fixes</dt>
              <dd className="font-semibold">{fixes.length}</dd>
            </div>
            <div className="rounded-lg border px-3 py-2">
              <dt className="text-xs text-muted-foreground">Field found</dt>
              <dd className="font-semibold">
                {okFrames} of {run.fits.length} frames
              </dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2">
            <Button onClick={finish}>
              <Crosshair className="size-4" /> Done with this play
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  )
}
