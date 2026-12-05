/**
 * "Track this play": chart a play from its clip with the computer doing the drawing (#97,
 * phase 2; issues #100–#103). Steps, all on the coach's computer:
 *
 *   1. Calibrate: tap where two yard lines cross the hashes on the snap frame (#100).
 *   2. Ball: tap the ball, say which way the offense goes.
 *   3. Seed: the 22 appear from the clip's formation; drag any dot onto its player (#102).
 *   4. Track: players are detected in each frame from the snap (#101) and followed (#102).
 *   5. Review: the tracked play loads into the editor with weak waypoints flagged (#103).
 *
 * The calibration and tracks are saved to `clip_tracks`; the video is never uploaded.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Crosshair, Footprints, Loader2, RotateCcw, ScanSearch, Users, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { loadClipTracks, saveClipTracks, type ChartMeta } from '../data/clipTracks'
import type { FormationTemplate } from '../diagram/templates'
import { fieldConfig, type HashRule } from '../field/fieldConfig'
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
import { FieldMarkersOverlay, type FieldMarker } from '../vision/FieldMarkersOverlay'
import { landmarkLabel, type Half } from '../vision/fieldGrid'
import { moveSeed, type SnapSpot } from '../vision/seed'
import { tracksToSource, type TrackedPlay } from '../vision/toSource'
import { LINEMEN_ON_TEMPLATE, track, type SeedPlayer, type TrackResult } from '../vision/track'
import { decodeTracks, encodeTracks, TracksTooLargeError } from '../vision/trackStore'
import { playName, type ChartClip } from './chartClips'
import { startChart } from './chartStart'
import type { ClipControls, ClipMedia } from './ClipPlayer'
import {
  chartedSide,
  detectFrames,
  seedMarkers,
  seedsForClip,
  snapFromBall,
  trackMarkers,
} from './trackPlay'

type Step = 'idle' | 'calibrate' | 'ball' | 'seed' | 'tracking' | 'review'

const SELECT =
  'h-8 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:focus-ring dark:bg-control/30'
const YARD_LINES = Array.from({ length: 11 }, (_, i) => i * 5)

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback)

/** A field point the camera surely sees: under the middle of the picture, near the bottom. */
function visibleAnchor(H: Mat3, media: { width: number; height: number }): Point {
  return project(H, { x: media.width / 2, y: media.height * 0.85 })
}

function YardLinePicker({
  label,
  value,
  onChange,
}: {
  label: string
  value: YardLinePick
  onChange: (v: YardLinePick) => void
}) {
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

export interface ClipTracking {
  /** Drawn over the clip by `ClipPlayer`. */
  overlay: (media: ClipMedia) => ReactNode
  panel: ReactNode
}

/**
 * State and UI for tracking one clip. The page renders `panel` under the clip and passes
 * `overlay` to the player.
 */
export function useClipTracking({
  clip,
  media,
  time,
  controls,
  teamId,
  demo,
  templates,
  onTracked,
}: {
  clip: ChartClip
  media: ClipMedia | null
  /** The playhead, seconds. */
  time: number
  controls: { current: ClipControls | null }
  teamId: string | null
  demo: boolean
  templates: readonly FormationTemplate[]
  /** A tracked play is ready for the editor. */
  onTracked: (play: TrackedPlay) => void
}): ClipTracking {
  const [step, setStep] = useState<Step>('idle')
  const [hashRule, setHashRule] = useState<HashRule>('NFHS')
  const [cal, setCal] = useState(() => initialCalibration())
  const [calibration, setCalibration] = useState<{ H: Mat3; angle: string } | null>(null)
  const [direction, setDirection] = useState<1 | -1>(1)
  const [snap, setSnap] = useState<SnapSpot | null>(null)
  const [seeds, setSeeds] = useState<SeedPlayer[]>([])
  const [linemenFixed, setLinemenFixed] = useState(true)
  const [progress, setProgress] = useState<{ t: number; end: number } | null>(null)
  const [abort, setAbort] = useState<AbortController | null>(null)
  const [result, setResult] = useState<TrackResult | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [restored, setRestored] = useState(false)

  const cfg = useMemo(() => fieldConfig(hashRule), [hashRule])
  const solved = useMemo(() => solve(cal, cfg), [cal, cfg])
  const start = useMemo(
    () =>
      startChart({ name: playName(clip), side: clip.side, formation: clip.formation, templates }),
    [clip, templates],
  )
  const snapT = clip.snapMs != null ? clip.snapMs / 1000 : null
  const onAngle = media != null && calibration != null && media.angle === calibration.angle

  // A clip tracked before: bring back its calibration and tracks.
  useEffect(() => {
    if (demo) return
    let cancelled = false
    loadClipTracks(clip.id).then(
      (row) => {
        if (cancelled || row == null || row.chart == null) return
        setCalibration({ H: row.homography, angle: row.chart.angle })
        if (row.chart.snap) {
          setSnap(row.chart.snap)
          setDirection(row.chart.snap.direction)
        }
        if (row.tracks) {
          setResult(decodeTracks(row.tracks))
          setRestored(true)
          setStep('review')
        }
      },
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [clip.id, demo])

  useEffect(() => () => abort?.abort(), [abort])

  async function persist(H: Mat3, chart: ChartMeta, tracked: TrackResult | null) {
    if (demo || teamId == null) return
    let stored = null
    if (tracked) {
      try {
        stored = encodeTracks(tracked)
      } catch (err) {
        if (err instanceof TracksTooLargeError) {
          setNotice('The tracks are too long to save; the play itself still saves.')
        } else throw err
      }
    }
    try {
      await saveClipTracks({ clipId: clip.id, teamId, homography: H, chart, tracks: stored })
    } catch (err) {
      setError(message(err, 'Could not save the tracking.'))
    }
  }

  function goToSnap() {
    if (snapT != null) controls.current?.seek(snapT)
  }

  function beginCalibrate() {
    setError(null)
    setNotice(null)
    goToSnap()
    setCal((c) => resetTaps(c))
    setStep('calibrate')
  }

  function acceptCalibration() {
    if (solved.status !== 'ok' || media == null) return
    const next = { H: solved.H, angle: media.angle }
    setCalibration(next)
    setSnap(null)
    setResult(null)
    void persist(next.H, { angle: next.angle, snap: null }, null)
    goToSnap()
    setStep('ball')
  }

  function placeBall(at: Point) {
    const spot = snapFromBall(at, direction)
    setSnap(spot)
    setSeeds(seedsForClip(start, spot))
    setStep('seed')
  }

  function flipDirection() {
    const next: 1 | -1 = direction === 1 ? -1 : 1
    setDirection(next)
    if (snap) {
      const spot = { ...snap, direction: next }
      setSnap(spot)
      setSeeds(seedsForClip(start, spot))
    }
  }

  function finish(tracked: TrackResult, spot: SnapSpot) {
    const play = tracksToSource(tracked, {
      snap: spot,
      side: chartedSide(clip.side),
      name: playName(clip),
      ...(start.formation ? { formation: start.formation } : {}),
    })
    setWarnings(play.warnings)
    onTracked(play)
  }

  async function runTracking() {
    if (calibration == null || snap == null || snapT == null || media == null) return
    setError(null)
    setNotice(null)
    const controller = new AbortController()
    setAbort(controller)
    setStep('tracking')
    const end = (clip.endMs - clip.startMs) / 1000
    setProgress({ t: snapT, end })
    let detector: { terminate(): void } | null = null
    try {
      const [{ createDetector }, { sampleFrames }] = await Promise.all([
        import('../vision/detector'),
        import('../vision/decode'),
      ])
      const d = createDetector()
      detector = d
      await d.init()
      const blob = await media.file.open()
      const frames = await detectFrames({
        frames: sampleFrames(blob, { signal: controller.signal }),
        detector: d,
        snapT,
        signal: controller.signal,
        onProgress: (t) => setProgress({ t, end }),
      })
      if (frames.length === 0) throw new Error('No frames were read after the snap.')
      const tracked = track(calibration.H, seeds, frames, {
        snapT,
        ...(linemenFixed ? { modes: LINEMEN_ON_TEMPLATE } : {}),
      })
      setResult(tracked)
      setRestored(false)
      finish(tracked, snap)
      setStep('review')
      void persist(calibration.H, { angle: calibration.angle, snap }, tracked)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setStep('seed')
      } else {
        setError(message(err, 'Tracking failed.'))
        setStep('seed')
      }
    } finally {
      detector?.terminate()
      setProgress(null)
      setAbort(null)
    }
  }

  function overlay(m: ClipMedia): ReactNode {
    const frame = { width: m.width, height: m.height }
    if (step === 'calibrate') {
      return (
        <CalibrationOverlay
          frame={frame}
          cfg={cfg}
          calibration={cal}
          solved={solved}
          showGrid
          onPlace={(id, p) => setCal((c) => placePoint(c, id, p))}
          onSelect={(id) => setCal((c) => selectPoint(c, id))}
        />
      )
    }
    if (calibration == null || m.angle !== calibration.angle) return null
    const anchor = visibleAnchor(calibration.H, m)
    const ball: FieldMarker[] = snap
      ? [{ id: 'ball', at: { x: snap.losX, y: snap.ballY }, label: '', tone: 'ball' }]
      : []
    if (step === 'ball') {
      return (
        <FieldMarkersOverlay
          frame={frame}
          H={calibration.H}
          anchor={anchor}
          markers={ball}
          grid={cfg}
          cursor="crosshair"
          onTap={placeBall}
        />
      )
    }
    if (step === 'seed') {
      return (
        <FieldMarkersOverlay
          frame={frame}
          H={calibration.H}
          anchor={anchor}
          markers={[...ball, ...seedMarkers(seeds)]}
          draggable
          onMove={(id, at) => setSeeds((s) => moveSeed(s, id, at))}
        />
      )
    }
    if (step === 'review' && result) {
      return (
        <FieldMarkersOverlay
          frame={frame}
          H={calibration.H}
          anchor={anchor}
          markers={trackMarkers(result, time)}
        />
      )
    }
    return null
  }

  const needsSnap = snapT == null
  const wrongAngle = calibration != null && media != null && !onAngle && step !== 'calibrate'

  const body = (() => {
    if (step === 'calibrate') {
      const active = cal.points.find((p) => p.id === cal.activeId)
      return (
        <>
          <p className="text-sm">
            {active
              ? active.image
                ? 'Drag a point to nudge it.'
                : `Tap ${landmarkLabel(active.landmark)}.`
              : solved.status === 'ok'
                ? 'Check the drawn lines sit on the painted ones, then use it.'
                : 'Select a point to move it.'}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <YardLinePicker
              label="Line 1"
              value={cal.lineA}
              onChange={(v) => setCal((c) => setLines(c, v, c.lineB))}
            />
            <YardLinePicker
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
            Left and right as seen on screen; near is the hash closer to the camera.
          </p>
          {solved.status === 'error' ? (
            <p className="text-sm text-destructive">{solved.message}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={solved.status !== 'ok'} onClick={acceptCalibration}>
              <Crosshair /> Use this calibration
            </Button>
            <Button size="sm" variant="outline" onClick={() => setCal((c) => resetTaps(c))}>
              <RotateCcw /> Clear taps
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setStep(calibration ? (snap ? 'seed' : 'ball') : 'idle')}
            >
              Cancel
            </Button>
          </div>
        </>
      )
    }
    if (step === 'ball') {
      return (
        <>
          <p className="text-sm">Tap the ball on the snap frame.</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={flipDirection}>
              Offense goes {direction === 1 ? 'right →' : '← left'}
            </Button>
            <Button size="sm" variant="ghost" onClick={beginCalibrate}>
              Recalibrate
            </Button>
          </div>
        </>
      )
    }
    if (step === 'seed') {
      return (
        <>
          <p className="text-sm">
            Lined up from {start.formation ?? 'a base formation'}. Drag any dot that isn’t on its
            player.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => void runTracking()}>
              <ScanSearch /> Track play
            </Button>
            <Button size="sm" variant="outline" onClick={flipDirection}>
              Offense goes {direction === 1 ? 'right →' : '← left'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setStep('ball')}>
              <Footprints /> Move the ball
            </Button>
          </div>
          <label className="flex items-center gap-1.5 text-xs">
            <input
              type="checkbox"
              checked={linemenFixed}
              onChange={(e) => setLinemenFixed(e.target.checked)}
            />
            Keep offensive linemen on their spots (their boxes merge in the pile)
          </label>
        </>
      )
    }
    if (step === 'tracking') {
      const pct = progress
        ? Math.round(
            ((progress.t - (snapT ?? 0)) / Math.max(0.1, progress.end - (snapT ?? 0))) * 100,
          )
        : 0
      return (
        <div className="flex flex-wrap items-center gap-3">
          <Loader2 className="size-4 animate-spin" />
          <span className="text-sm tabular-nums" role="status">
            Finding players… {Math.max(0, Math.min(100, pct))}%
          </span>
          <Button size="sm" variant="ghost" onClick={() => abort?.abort()}>
            <X /> Stop
          </Button>
        </div>
      )
    }
    if (step === 'review' && result) {
      return (
        <>
          <p className="text-sm">
            {restored
              ? 'Tracked before. The dots on the clip follow each player as it plays.'
              : 'Tracked. The play is in the editor; check the flagged waypoints.'}
          </p>
          {warnings.length > 0 ? (
            <ul className="list-disc pl-5 text-xs text-muted-foreground">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {restored && snap ? (
              <Button size="sm" onClick={() => finish(result, snap)}>
                Load the tracked play
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                goToSnap()
                if (snap) setSeeds(seedsForClip(start, snap))
                setStep(snap ? 'seed' : 'ball')
              }}
            >
              <Users /> Track again
            </Button>
            <Button size="sm" variant="ghost" onClick={beginCalibrate}>
              Recalibrate
            </Button>
          </div>
        </>
      )
    }
    return (
      <>
        <p className="text-sm text-muted-foreground">
          Let the computer draw this play: calibrate the field, line up the 22, and it follows them
          through the clip. Everything runs on this computer.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={needsSnap || media == null} onClick={beginCalibrate}>
            <ScanSearch /> Track this play
          </Button>
          {calibration != null && onAngle ? (
            <Button
              size="sm"
              variant="outline"
              disabled={needsSnap}
              onClick={() => {
                goToSnap()
                setStep(snap ? 'seed' : 'ball')
                if (snap) setSeeds(seedsForClip(start, snap))
              }}
            >
              Use the saved calibration
            </Button>
          ) : null}
        </div>
        {needsSnap ? <p className="text-xs text-muted-foreground">Set the snap first.</p> : null}
      </>
    )
  })()

  const panel = (
    <section
      aria-label="Track this play"
      className="grid gap-2 rounded-xl border bg-card p-3"
      data-testid="track-panel"
      data-step={step}
    >
      <h3 className="text-sm font-semibold">Track this play</h3>
      {wrongAngle ? (
        <p className="text-sm text-muted-foreground">
          Calibrated on {calibration.angle}. Switch to {calibration.angle} to see the tracking.
        </p>
      ) : (
        body
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {notice ? <p className="text-sm">{notice}</p> : null}
    </section>
  )

  return { overlay, panel }
}
