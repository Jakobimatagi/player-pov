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
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Crosshair,
  Footprints,
  Loader2,
  RotateCcw,
  ScanSearch,
  Sparkles,
  Users,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { loadClipTracks, saveClipTracks, type ChartMeta, type StoredAuto } from '../data/clipTracks'
import {
  autoPlay,
  NeedsTap,
  SkipPlay,
  SNAP_SEARCH_SECONDS,
  SURE_SNAP,
  type AutoPlay,
  type TeamColors,
} from '../film/autoPlay'
import { AutoChartCard } from './AutoChartCard'
import { corrected, losYardLine, playerName } from './autoChartLabels'
import { cleanDiagram } from './cleanDiagram'
import type { AutoChart } from '../vision/autoChart'
import { breakdownYardLine } from '../vision/yardAnchor'
import { autoChart } from '../vision/autoChart'
import { storedFromRun, type AutoStatus } from './useAutoCharting'
import type { FormationTemplate } from '../diagram/templates'
import { fieldConfig, type HashRule } from '../field/fieldConfig'
import { findSnap, pixelMotion } from '../vision/autoSnap'
import { snapFromMotion } from '../vision/snapOnField'
import { project, type Mat3, type Point } from '../vision/calibrate'
import type { Detector } from '../vision/detector'
import { guessFormation, snapSeedsToPlayers } from '../vision/formationGuess'
import { proposeCalibration, shiftCalibration, snapToPaint } from '../vision/lineSnap'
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
import {
  footPoint,
  LINEMEN_ON_TEMPLATE,
  track,
  type FrameDetections,
  type SeedPlayer,
  type TrackResult,
} from '../vision/track'
import { decodeTracks, encodeTracks, TracksTooLargeError } from '../vision/trackStore'
import { FieldFollower } from '../vision/fieldFollow'
import { fullSizeH, homographyAt, scaledH } from '../film/trackTest'
import type { SampledFrame } from '../vision/decode'
import { formatClipTime, playName, snapFromTime, type ChartClip } from './chartClips'
import { offenseFormations, startChart, type ChartStart } from './chartStart'
import type { ClipControls, ClipMedia } from './ClipPlayer'
import {
  chartedSide,
  detectFrames,
  seedMarkers,
  seedsForClip,
  snapFromBall,
  trackMarkers,
} from './trackPlay'

type Step =
  'idle' | 'auto' | 'finding' | 'propose' | 'calibrate' | 'ball' | 'seed' | 'tracking' | 'review'

/** The last calibration accepted per camera angle in this tab: the next clip starts from it. */
const lastCalibration = new Map<string, Mat3>()
/** Whether that field's yard lines were known (the coach's picks, the paint, the last play). */
const lastKnown = new Map<string, boolean>()

/** Players found in a frame, in field yards. */
function playersInYards(H: Mat3, frame: FrameDetections | null): Point[] {
  if (frame == null) return []
  return frame.detections.filter((d) => d.score >= 0.3).map((d) => project(H, footPoint(d)))
}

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
  onSnap,
  auto,
  colors,
  defaultHashRule,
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
  /** Record the snap found from player motion, ms inside the clip. */
  onSnap: (snapMs: number) => void
  /** What "Chart every play" found for this clip, if it ran. */
  auto?: AutoStatus | undefined
  /** The game's jersey colours, from when it was loaded. */
  colors?: TeamColors | null
  /** The game's hash marks, from when it was loaded. */
  defaultHashRule?: HashRule
}): ClipTracking {
  const [step, setStep] = useState<Step>('idle')
  const [hashRule, setHashRule] = useState<HashRule>(defaultHashRule ?? 'NFHS')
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
  /** The last run skipped the play as a kick; the coach can say it is a normal play. */
  const [skippedKick, setSkippedKick] = useState(false)
  const [restored, setRestored] = useState(false)
  const [proposal, setProposal] = useState<{ H: Mat3; used: number } | null>(null)
  const [chosen, setChosen] = useState<ChartStart | null>(null)
  const [early, setEarly] = useState<FrameDetections[]>([])
  const [busy, setBusy] = useState(false)
  /** The field fit of every tracked frame (the camera pans and zooms through a play). */
  const [frameFits, setFrameFits] = useState<{ times: number[]; Hs: Mat3[] } | null>(null)
  const [show, setShow] = useState({ offense: true, defense: true, routes: true, lines: true })
  const [autoSaved, setAutoSaved] = useState<StoredAuto | null>(null)
  const [autoT, setAutoT] = useState(0)
  /** The labels to show: this session's, or what "Chart every play" left when it stopped. */
  const labelsNow = autoSaved ?? (auto?.state === 'needs' ? auto.saved : null)
  const frameImage = useRef<ImageData | null>(null)
  const detectorRef = useRef<Promise<Detector> | null>(null)

  const cfg = useMemo(() => fieldConfig(hashRule), [hashRule])
  const solved = useMemo(() => solve(cal, cfg), [cal, cfg])
  const start = useMemo(
    () =>
      startChart({ name: playName(clip), side: clip.side, formation: clip.formation, templates }),
    [clip, templates],
  )
  const current = chosen ?? start
  const snapT = clip.snapMs != null ? clip.snapMs / 1000 : null
  const onAngle = media != null && calibration != null && media.angle === calibration.angle

  /** The last finished run of "Chart every play" put in the editor. */
  const adopted = useRef<AutoPlay | null>(null)

  // A clip tracked before: bring back its calibration and tracks, and draw the play in the editor
  // unless the clip already has a saved play there.
  useEffect(() => {
    if (demo) return
    let cancelled = false
    loadClipTracks(clip.id).then(
      (row) => {
        if (cancelled || adopted.current != null || row == null || row.chart == null) return
        setCalibration({ H: row.homography, angle: row.chart.angle })
        if (row.chart.auto) setAutoSaved(row.chart.auto)
        if (row.chart.snap) {
          setSnap(row.chart.snap)
          setDirection(row.chart.snap.direction)
        }
        if (row.tracks) {
          const before = decodeTracks(row.tracks)
          setResult(before)
          setRestored(true)
          setStep('review')
          if (clip.playId == null && row.chart.snap) {
            finish(before, row.chart.snap, row.chart.auto ?? null)
          }
        }
      },
      () => {},
    )
    return () => {
      cancelled = true
    }
    // Once per clip; finish reads this clip's fields as they are when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.id, demo])

  useEffect(() => () => abort?.abort(), [abort])
  useEffect(
    () => () => {
      void detectorRef.current?.then((d) => d.terminate()).catch(() => {})
    },
    [],
  )

  /** One detector for the clip, loaded on first use (the model and runtime are large). */
  function getDetector(): Promise<Detector> {
    if (detectorRef.current == null) {
      detectorRef.current = import('../vision/detector').then(async ({ createDetector }) => {
        const d = createDetector()
        await d.init()
        return d
      })
      detectorRef.current.catch(() => {
        detectorRef.current = null
      })
    }
    return detectorRef.current
  }

  /** Detections in the frame on screen now (the snap frame), for seeding. */
  async function detectShownFrame(): Promise<FrameDetections | null> {
    const at = controls.current?.currentTime() ?? 0
    const nearest = early.reduce<FrameDetections | null>(
      (a, f) =>
        Math.abs(f.t - at) < 0.06 && (a == null || Math.abs(f.t - at) < Math.abs(a.t - at)) ? f : a,
      null,
    )
    if (nearest) return nearest
    const image = controls.current?.grabFrame()
    if (image == null || typeof createImageBitmap === 'undefined') return null
    const d = await getDetector()
    const bitmap = await createImageBitmap(image)
    const { result } = await d.detect(bitmap, { frameIndex: 0, t: at })
    return { t: result.t, detections: result.detections }
  }

  async function findTheSnap() {
    if (media == null) return
    setError(null)
    setNotice(null)
    setStep('finding')
    const controller = new AbortController()
    setAbort(controller)
    try {
      const [d, { sampleFrames }] = await Promise.all([getDetector(), import('../vision/decode')])
      const blob = await media.file.open()
      const frames: FrameDetections[] = []
      for await (const sampled of sampleFrames(blob, { signal: controller.signal })) {
        if (sampled.t > SNAP_SEARCH_SECONDS) {
          sampled.frame.close()
          break
        }
        const { result } = await d.detect(sampled.frame, {
          frameIndex: sampled.index,
          t: sampled.t,
        })
        frames.push({ t: result.t, detections: result.detections })
      }
      setEarly(frames)
      // The strict rule first; else the best guess from when motion steps up, marked unsure.
      const guess =
        findSnap(frames, { maxSeconds: SNAP_SEARCH_SECONDS }) ??
        snapFromMotion(pixelMotion(frames, { maxSeconds: SNAP_SEARCH_SECONDS }))
      if (guess == null) {
        setError('No clear snap in the first seconds. Step to it and press Set snap.')
      } else {
        onSnap(snapFromTime(clip, guess.t))
        await controls.current?.seekTo(guess.t)
        setNotice(
          `Snap found at ${formatClipTime(guess.t)}${guess.confidence < SURE_SNAP ? ' (not sure: check it)' : ''}.`,
        )
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(message(err, 'Could not look for the snap.'))
      }
    } finally {
      setAbort(null)
      setStep('idle')
    }
  }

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

  /** `at`: the snap to calibrate on, when it was just found and the clip doesn't know it yet. */
  async function beginCalibrate(at?: number) {
    setError(null)
    setNotice(null)
    setCal((c) => resetTaps(c))
    const seekTo = at ?? snapT
    if (seekTo != null) await controls.current?.seekTo(seekTo)
    const image = controls.current?.grabFrame() ?? null
    frameImage.current = image
    const previous =
      media == null
        ? undefined
        : calibration?.angle === media.angle
          ? calibration.H
          : lastCalibration.get(media.angle)
    if (image && previous) {
      const found = proposeCalibration(image, previous, cfg)
      if (found) {
        setProposal({ H: found.H, used: found.used.length })
        setStep('propose')
        return
      }
      setNotice('The last calibration doesn’t fit this frame; tap the four points.')
    }
    setStep('calibrate')
  }

  /** A tap lands on the painted crossing under it; a drag (nudging a placed point) doesn't. */
  function placeCalibrationPoint(id: string, p: Point) {
    const placed = cal.points.find((q) => q.id === id)?.image != null
    const image = frameImage.current
    const snapped = !placed && image ? snapToPaint(image, p) : null
    setCal((c) => placePoint(c, id, snapped?.point ?? p))
  }

  function acceptCalibration() {
    if (solved.status !== 'ok') return
    acceptH(solved.H)
  }

  function acceptH(H: Mat3) {
    if (media == null) return
    const next = { H, angle: media.angle }
    lastCalibration.set(media.angle, H)
    lastKnown.set(media.angle, true)
    setProposal(null)
    setCalibration(next)
    setSnap(null)
    setResult(null)
    void persist(next.H, { angle: next.angle, snap: null }, null)
    goToSnap()
    setStep('ball')
  }

  async function placeBall(at: Point) {
    if (calibration == null) return
    const spot = snapFromBall(at, direction)
    setSnap(spot)
    setSeeds(seedsForClip(current, spot))
    setStep('seed')
    setBusy(true)
    try {
      const players = playersInYards(calibration.H, await detectShownFrame())
      if (players.length < 8) return
      // What the film shows at the snap, against what the breakdown says.
      const guess = guessFormation(offenseFormations(templates), players, spot, {
        breakdownName: start.formation ?? clip.formation,
      })
      let base = start
      if (guess.best && guess.best.matched >= 8 && guess.best.name !== start.formation) {
        base = startChart({
          name: playName(clip),
          side: clip.side,
          formation: guess.best.name,
          templates,
        })
      }
      setChosen(base === start ? null : base)
      const placed = snapSeedsToPlayers(seedsForClip(base, spot), players)
      setSeeds(placed.seeds)
      const said = clip.formation ? ` (breakdown: ${clip.formation})` : ''
      setNotice(
        `${guess.best ? `Looks like ${guess.best.name}${guess.agreesWithBreakdown === false ? said : ''}. ` : ''}${placed.moved} of ${placed.seeds.length} dots put on players.`,
      )
    } catch {
      // No detector (model not hosted): the dots stay on the formation for the coach to place.
    } finally {
      setBusy(false)
    }
  }

  function flipDirection() {
    const next: 1 | -1 = direction === 1 ? -1 : 1
    setDirection(next)
    if (snap) {
      const spot = { ...snap, direction: next }
      setSnap(spot)
      setSeeds(seedsForClip(current, spot))
    }
  }

  function finish(tracked: TrackResult, spot: SnapSpot, labels: StoredAuto | null = autoSaved) {
    const formation =
      (labels?.chart ? (corrected(labels, 'formation') ?? labels.chart.formation) : null) ??
      current.formation
    const side = clip.side == null && labels?.oursOn ? labels.oursOn : chartedSide(clip.side)
    const play = tracksToSource(tracked, {
      snap: spot,
      side,
      name: playName(clip),
      ...(formation ? { formation } : {}),
    })
    const yard = losYardLine(labels, clip)
    if (yard != null) play.source.ballSpot = { ...play.source.ballSpot, yardLine: yard }
    if (labels?.chart) {
      const type = (corrected(labels, 'playType') ?? labels.chart.playType) as AutoChart['playType']
      play.clean = cleanDiagram(tracked, spot, labels.chart, type)
    }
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
    try {
      const [d, { sampleFrames }] = await Promise.all([getDetector(), import('../vision/decode')])
      const blob = await media.file.open()
      // Follow the field frame by frame as the camera pans and zooms, on a smaller copy of each
      // frame (the fit samples along the lines, so full size isn't needed). Same frames, same
      // order as the detector gets.
      const fit = { times: [] as number[], Hs: [] as Mat3[] }
      const H0 = calibration.H
      let follower: FieldFollower | null = null
      let canvas: OffscreenCanvas | null = null
      async function* withFieldFit(src: AsyncIterable<SampledFrame>) {
        for await (const f of src) {
          if (f.t >= snapT! - 0.11 && typeof OffscreenCanvas !== 'undefined') {
            const s = Math.min(1, 960 / f.width)
            const w = Math.round(f.width * s)
            const h = Math.round(f.height * s)
            canvas ??= new OffscreenCanvas(w, h)
            const ctx = canvas.getContext('2d', { willReadFrequently: true })
            if (ctx) {
              ctx.drawImage(f.frame, 0, 0, w, h)
              if (follower == null) {
                follower = new FieldFollower(scaledH(H0, s), { cfg })
                fit.Hs.push(H0)
              } else {
                fit.Hs.push(fullSizeH(follower.next(ctx.getImageData(0, 0, w, h)).H, s))
              }
              fit.times.push(f.t)
            }
          }
          yield f
        }
      }
      const frames = await detectFrames({
        frames: withFieldFit(sampleFrames(blob, { signal: controller.signal })),
        detector: d,
        snapT,
        signal: controller.signal,
        onProgress: (t) => setProgress({ t, end }),
      })
      if (frames.length === 0) throw new Error('No frames were read after the snap.')
      const perFrame = fit.Hs.length === frames.length
      setFrameFits(perFrame ? fit : null)
      const tracked = track(perFrame ? (_f, i) => fit.Hs[i]! : H0, seeds, frames, {
        snapT,
        ...(linemenFixed ? { modes: LINEMEN_ON_TEMPLATE } : {}),
      })
      setResult(tracked)
      setRestored(false)
      // Name the formation, routes and play type even when a step was done by hand, and note
      // which steps the coach did.
      const stopped = labelsNow?.stoppedAt
      const labels: StoredAuto = {
        chart: autoChart(tracked, snap),
        steps: {
          snap: labelsNow?.steps.snap ?? 'coach',
          field: stopped === 'field' || !labelsNow ? 'coach' : (labelsNow.steps.field ?? 'film'),
          ball: 'coach',
          teams: 'coach',
          players: 'coach',
        },
        ...(stopped ? { stoppedAt: stopped } : {}),
        notes: labelsNow?.notes ?? [],
        oursOn: null,
        corrections: [],
      }
      setAutoSaved(labels)
      // The run finished on this field, so the next clip can start from it.
      lastCalibration.set(calibration.angle, calibration.H)
      finish(tracked, snap, labels)
      setStep('review')
      void persist(calibration.H, { angle: calibration.angle, snap, auto: labels }, tracked)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setStep('seed')
      } else {
        setError(message(err, 'Tracking failed.'))
        setStep('seed')
      }
    } finally {
      setProgress(null)
      setAbort(null)
    }
  }

  /** Take what the no-tap run found: the play goes straight to review. */
  function adopt(run: AutoPlay, saved: StoredAuto) {
    const H = run.H0
    const angle = media?.angle ?? 'Wide'
    setHashRule(run.hashRule)
    lastCalibration.set(angle, H)
    lastKnown.set(angle, run.yardFrom != null)
    setCalibration({ H, angle })
    setSnap(run.spot)
    setDirection(run.spot.direction)
    setSeeds(run.seeds)
    setResult(run.tracks)
    setFrameFits(run.fits)
    setAutoSaved(saved)
    setRestored(false)
    setStep('review')
    finish(run.tracks, run.spot, saved)
  }

  // "Chart every play" finished this clip while it was open, or before it was opened.
  useEffect(() => {
    if (auto?.state === 'done' && adopted.current !== auto.run) {
      adopted.current = auto.run
      adopt(auto.run, auto.saved)
    }
    // adopt reads the latest state; only a new run should trigger it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto])

  function saveAuto(next: StoredAuto) {
    setAutoSaved(next)
    if (calibration) {
      void persist(calibration.H, { angle: calibration.angle, snap, auto: next }, result)
    }
  }

  async function chartForMe(opts: { notKick?: boolean } = {}) {
    if (media == null) return
    setError(null)
    setNotice(null)
    setSkippedKick(false)
    setStep('auto')
    setAutoT(0)
    const controller = new AbortController()
    setAbort(controller)
    try {
      const [d, { sampleFrames }] = await Promise.all([getDetector(), import('../vision/decode')])
      const blob = await media.file.open()
      const previous =
        calibration?.angle === media.angle ? calibration.H : lastCalibration.get(media.angle)
      const run = await autoPlay({
        frames: sampleFrames(blob, { signal: controller.signal }),
        reopen: () => sampleFrames(blob, { signal: controller.signal }),
        detector: d,
        cfg,
        colors: colors ?? null,
        snapT,
        previousH: previous ?? null,
        previousKnown: lastKnown.get(media.angle) ?? false,
        notKick: opts.notKick ?? false,
        onProgress: setAutoT,
      })
      if (snapT == null) onSnap(snapFromTime(clip, run.snapT))
      const saved = storedFromRun(run)
      adopt(run, saved)
      void persist(run.H0, { angle: media.angle, snap: run.spot, auto: saved }, run.tracks)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setStep('idle')
      } else if (err instanceof SkipPlay) {
        setStep('idle')
        setNotice(err.message)
        setSkippedKick(true)
      } else if (err instanceof NeedsTap) {
        setAutoSaved({
          chart: null,
          steps: {},
          stoppedAt: err.step,
          notes: [err.message],
          oursOn: null,
          corrections: [],
        })
        const { snapT: foundSnap, H0, hashRule: foundRule } = err.partial
        if (foundSnap != null && snapT == null) onSnap(snapFromTime(clip, foundSnap))
        // The grid drawn from here on uses the hash marks the run read from the film.
        if (foundRule) setHashRule(foundRule)
        // The snap this run found; the clip's own may still be the old one.
        const snapAt = foundSnap ?? snapT
        if (err.step === 'snap') {
          setStep('idle')
          setError(
            `${err.message} Step to the snap and press Set snap, then Chart it for me again.`,
          )
        } else if (err.step === 'field') {
          setNotice(`${err.message} Tap the four points once; the rest is still automatic.`)
          await beginCalibrate(snapAt ?? undefined)
        } else if (H0) {
          // Not saved for the next play yet: only a finished run or the coach's accept does that.
          setCalibration({ H: H0, angle: media.angle })
          if (snapAt != null) await controls.current?.seekTo(snapAt)
          setNotice(`${err.message} Tap the ball at the snap.`)
          setStep('ball')
        } else {
          setStep('idle')
          setError(err.message)
        }
      } else {
        setStep('idle')
        setError(message(err, 'Charting this play failed.'))
      }
    } finally {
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
          onPlace={placeCalibrationPoint}
          onSelect={(id) => setCal((c) => selectPoint(c, id))}
        />
      )
    }
    if (step === 'propose' && proposal) {
      return (
        <FieldMarkersOverlay
          frame={frame}
          H={proposal.H}
          anchor={visibleAnchor(proposal.H, m)}
          markers={[]}
          grid={cfg}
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
          onTap={(at) => void placeBall(at)}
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
      const H = (frameFits && homographyAt(frameFits.times, frameFits.Hs, time)) ?? calibration.H
      const shown = (tone: string) =>
        tone === 'offense' ? show.offense : tone === 'defense' ? show.defense : true
      return (
        <FieldMarkersOverlay
          frame={frame}
          H={H}
          anchor={visibleAnchor(H, m)}
          markers={trackMarkers(result, time).filter((mk) => shown(mk.tone))}
          trails={
            show.routes
              ? result.players
                  .filter((p) => shown(p.team) && p.mode === 'track')
                  .map((p) => ({
                    id: p.id,
                    tone: p.team,
                    points: p.points.filter((q) => q.t <= time && q.state !== 'lost'),
                  }))
              : []
          }
          {...(show.lines ? { grid: cfg } : {})}
        />
      )
    }
    return null
  }

  const needsSnap = snapT == null
  const wrongAngle = calibration != null && media != null && !onAngle && step !== 'calibrate'

  const body = (() => {
    if (step === 'auto') {
      const end = (clip.endMs - clip.startMs) / 1000 || 1
      return (
        <div className="flex flex-wrap items-center gap-3">
          <Loader2 className="size-4 animate-spin" />
          <span className="text-sm tabular-nums" role="status">
            Charting this play… {Math.round(Math.min(1, autoT / end) * 100)}%
          </span>
          <Button size="sm" variant="ghost" onClick={() => abort?.abort()}>
            <X /> Stop
          </Button>
        </div>
      )
    }
    if (step === 'finding') {
      return (
        <div className="flex flex-wrap items-center gap-3">
          <Loader2 className="size-4 animate-spin" />
          <span className="text-sm" role="status">
            Looking for the snap…
          </span>
          <Button size="sm" variant="ghost" onClick={() => abort?.abort()}>
            <X /> Stop
          </Button>
        </div>
      )
    }
    if (step === 'propose' && proposal) {
      return (
        <>
          <p className="text-sm">
            Calibrated from the last clip ({proposal.used} crossings found on the paint). Do the
            lines sit on the painted ones?
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => acceptH(proposal.H)}>
              <Crosshair /> Use it
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label="Shift the grid 5 yards left"
              onClick={() => setProposal({ ...proposal, H: shiftCalibration(proposal.H, 5) })}
            >
              ← 5 yd
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label="Shift the grid 5 yards right"
              onClick={() => setProposal({ ...proposal, H: shiftCalibration(proposal.H, -5) })}
            >
              5 yd →
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setStep('calibrate')}>
              Tap it myself
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Yard lines repeat every 5 yards: if the grid is one line off, shift it.
          </p>
        </>
      )
    }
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
            <Button size="sm" variant="ghost" onClick={() => void beginCalibrate()}>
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
            {busy
              ? 'Finding the players at the snap…'
              : `Lined up from ${current.formation ?? 'a base formation'}. Drag any dot that isn’t on its player.`}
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
          {autoSaved ? (
            <AutoChartCard
              auto={autoSaved}
              onChange={(next) => {
                saveAuto(next)
                if (result && snap) finish(result, snap, next)
              }}
              names={playerName}
              breakdownYard={breakdownYardLine(clip.yardLine, clip.side)}
            />
          ) : null}
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
            role="group"
            aria-label="Show on the film"
          >
            <span className="text-muted-foreground">Show</span>
            {(
              [
                ['offense', 'Offense'],
                ['defense', 'Defense'],
                ['routes', 'Routes'],
                ['lines', 'Field lines'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={show[key]}
                  onChange={(e) => setShow((v) => ({ ...v, [key]: e.target.checked }))}
                />
                {label}
              </label>
            ))}
          </div>
          {frameFits ? (
            <p className="text-xs text-muted-foreground">
              The field is followed frame by frame, so dots stay put when the camera pans. If the
              faint lines slide off the paint, the dots there are off too.
            </p>
          ) : null}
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
                if (snap) setSeeds(seedsForClip(current, snap))
                setStep(snap ? 'seed' : 'ball')
              }}
            >
              <Users /> Track again
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void beginCalibrate()}>
              Recalibrate
            </Button>
          </div>
        </>
      )
    }
    return (
      <>
        <p className="text-sm text-muted-foreground">
          Let the computer chart this play: it finds the snap, reads the field from the paint,
          follows all 22 and names the formation, routes and play type. You check it. Everything
          runs on this computer.
        </p>
        {labelsNow?.stoppedAt ? (
          <AutoChartCard auto={labelsNow} onChange={setAutoSaved} names={playerName} />
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={media == null} onClick={() => void chartForMe()}>
            <Sparkles /> Chart it for me
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={media == null}
            onClick={() => void findTheSnap()}
          >
            <Footprints /> Find the snap
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={needsSnap || media == null}
            onClick={() => void beginCalibrate()}
          >
            <ScanSearch /> Track by hand
          </Button>
          {calibration != null && onAngle ? (
            <Button
              size="sm"
              variant="outline"
              disabled={needsSnap}
              onClick={() => {
                goToSnap()
                setStep(snap ? 'seed' : 'ball')
                if (snap) setSeeds(seedsForClip(current, snap))
              }}
            >
              Use the saved calibration
            </Button>
          ) : null}
        </div>
        {needsSnap ? (
          <p className="text-xs text-muted-foreground">
            Tracking by hand needs the snap first; Chart it for me finds it.
          </p>
        ) : null}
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
      {skippedKick || (auto?.state === 'skipped' && step === 'idle') ? (
        <div className="flex flex-wrap items-center gap-2">
          {auto?.state === 'skipped' && !skippedKick ? (
            <p className="text-sm">{auto.message}</p>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => void chartForMe({ notKick: true })}>
            This is a normal play
          </Button>
        </div>
      ) : null}
    </section>
  )

  return { overlay, panel }
}
