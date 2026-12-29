import { Canvas, useFrame } from '@react-three/fiber'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { cn } from 'cn'
import { cameraState, notePlay, selectMode, startAsPlayer } from '../camera/cameraState'
import { fieldConfigFromSearch } from '../field/fieldConfig'
import { qualityState } from '../gfx/quality'
import { useCappedDpr } from '../gfx/useCappedDpr'
import { detectWebGL } from '../gfx/webglSupport'
import type { CompiledPlay } from '../play/types'
import { clockState, openPlayClock, replayClock } from '../playback/clockState'
import { useClock } from '../playback/useClock'
import { CameraRig } from '../scene/CameraRig'
import { Field } from '../scene/Field'
import { Players } from '../scene/Players'
import { Sky } from '../scene/Sky'
import { Surroundings } from '../scene/Surroundings'
import { NoWebGL } from '../ui/NoWebGL'
import { COVERAGE_INFO, COVERAGES, type Coverage } from './coverages'
import { compileSnap, compileThrow } from './playFile'
import {
  judgeRead,
  outcomeLine,
  scoreSnap,
  SNAP_MAX,
  type ReadVerdict,
  type SnapScore,
} from './score'
import { simulateSnap, type SnapSpec } from './sim'
import { resolveThrow, sackResult, type ThrowResult } from './throw'

/** One snap to play: the snap itself, and the coach's answer if there is one. */
export interface Round {
  id: string
  spec: SnapSpec
  /** The receiver's slot id the coach wants, and why. */
  coachKey?: { slot: string; note: string } | null
  /** Shown before the snap, such as the play's name. */
  title?: string
}

export interface RoundRecord {
  score: SnapScore
  result: ThrowResult
  verdict: ReadVerdict
  coverage: Coverage
}

type Phase = 'presnap' | 'live' | 'flight' | 'call' | 'reveal'

/** The QB can't throw what he hasn't caught. */
const EARLIEST_THROW = 0.45

function ClockMount() {
  useClock()
  return null
}

/** Watches the clock for the rush getting home and the ball coming down. */
function Watcher({ onTick }: { onTick: (t: number, playing: boolean) => void }) {
  useFrame(() => onTick(clockState.tRef.current, clockState.playingRef.current))
  return null
}

export function ReadGame({
  round,
  roundLabel,
  onDone,
  doneLabel = 'Next snap',
}: {
  round: Round
  /** Such as "Snap 2 of 5". */
  roundLabel?: string
  onDone: (record: RoundRecord) => void
  doneLabel?: string
}) {
  const [webglOk] = useState(detectWebGL)
  const sim = useMemo(() => simulateSnap(round.spec), [round])
  const base = useMemo(() => compileSnap(sim, round.id), [sim, round.id])
  const [play, setPlay] = useState<CompiledPlay>(base)
  const [phase, setPhase] = useState<Phase>('presnap')
  const [result, setResult] = useState<ThrowResult | null>(null)
  const [record, setRecord] = useState<RoundRecord | null>(null)
  const phaseRef = useRef<Phase>('presnap')
  const thrownRef = useRef<ThrowResult | null>(null)
  const [smoothEdges] = useState(() => qualityState.level === 0)
  const dpr = useCappedDpr(1.5)

  const go = useCallback((next: Phase) => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  const keyTarget = useMemo(() => {
    const slot = round.coachKey?.slot
    if (slot == null) return null
    const target = sim.ids.indexOf(slot)
    return target >= 0 ? { target, note: round.coachKey?.note ?? '' } : null
  }, [round, sim])

  // A new snap: back to the line, through the QB's eyes. Parents give each round its own
  // key, so the game state starts fresh with it; this sets up the camera and the clock.
  useLayoutEffect(() => {
    notePlay(round.id, sim.qb)
    if (cameraState.mode !== 'pov') selectMode('pov', sim.qb)
    startAsPlayer(sim.qb)
    openPlayClock(round.id, 0, base.meta.duration)
    clockState.tRef.current = 0
    clockState.playingRef.current = false
  }, [base, round.id, sim.qb])

  const snap = useCallback(() => {
    if (phaseRef.current !== 'presnap') return
    clockState.tRef.current = 0
    clockState.playingRef.current = true
    go('live')
  }, [go])

  const land = useCallback(
    (thrown: ThrowResult) => {
      setResult(thrown)
      go('call')
    },
    [go],
  )

  const throwTo = useCallback(
    (target: number) => {
      if (phaseRef.current !== 'live') return
      const t = Math.max(EARLIEST_THROW, clockState.tRef.current)
      const thrown = resolveThrow(sim, target, t)
      const next = compileThrow(sim, thrown, round.id)
      setPlay(next)
      thrownRef.current = thrown
      openPlayClock(round.id, 0, next.meta.duration)
      clockState.tRef.current = t
      clockState.playingRef.current = true
      go('flight')
    },
    [go, round.id, sim],
  )

  const onTick = useCallback(
    (t: number, playing: boolean) => {
      if (phaseRef.current === 'live' && t >= sim.pressureT) {
        clockState.playingRef.current = false
        land(sackResult(sim))
      } else if (phaseRef.current === 'flight' && !playing && thrownRef.current != null) {
        land(thrownRef.current)
      }
    },
    [land, sim],
  )

  const call = useCallback(
    (coverage: Coverage) => {
      if (phaseRef.current !== 'call' || result == null) return
      const verdict = judgeRead(sim, result, keyTarget)
      const score = scoreSnap(result, verdict.right, coverage, sim.coverage)
      setRecord({ score, result, verdict, coverage: sim.coverage })
      go('reveal')
    },
    [go, keyTarget, result, sim],
  )

  const watchAgain = useCallback(() => {
    selectMode(cameraState.mode === 'topdown' ? 'pov' : 'topdown', sim.qb)
    replayClock()
  }, [sim.qb])

  // Keys: space snaps, 1 to 5 throw left to right, then 0 to 4 name the coverage.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
        return
      }
      const phaseNow = phaseRef.current
      if (event.key === ' ' && phaseNow === 'presnap') {
        event.preventDefault()
        snap()
        return
      }
      const n = Number(event.key)
      if (!Number.isInteger(n)) return
      if (phaseNow === 'live') {
        const target = sim.eligible[n - 1]
        if (target != null) throwTo(target)
      } else if (phaseNow === 'call') {
        const coverage = COVERAGES[n]
        if (coverage != null) call(coverage)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [call, sim.eligible, snap, throwTo])

  if (!webglOk) return <NoWebGL showReload={false} />

  return (
    <div className="relative h-full min-h-[480px] w-full overflow-hidden bg-background">
      <Canvas
        frameloop="always"
        dpr={dpr}
        gl={{
          antialias: smoothEdges,
          stencil: true,
          powerPreference: 'high-performance',
          failIfMajorPerformanceCaveat: false,
        }}
      >
        <Sky />
        <Surroundings />
        <Field
          config={fieldConfigFromSearch('')}
          losX={play.meta.lineOfScrimmageX}
          ballY={play.meta.ballY}
          showSpot={false}
        />
        <Players play={play} />
        <CameraRig play={play} />
        <ClockMount />
        <Watcher onTick={onTick} />
      </Canvas>

      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3">
        <div className="rounded-lg bg-background/80 px-3 py-2 text-sm backdrop-blur">
          {roundLabel != null && <p className="font-semibold">{roundLabel}</p>}
          <p className="text-muted-foreground">
            {round.title ?? sim.formation}
            {phase !== 'presnap' && phase !== 'live' && round.title == null ? `, ${sim.name}` : ''}
          </p>
        </div>
        {phase === 'live' && <PocketClock pressureT={sim.pressureT} />}
      </div>

      <div className="absolute inset-x-0 bottom-0 p-3">
        <div className="mx-auto max-w-xl rounded-xl border bg-background/90 p-3 shadow-lg backdrop-blur">
          {phase === 'presnap' && (
            <div className="flex flex-col gap-3">
              <p className="text-sm">
                Read the safeties before the snap. After it, throw to the receiver who&apos;s open.
              </p>
              <button
                type="button"
                className="h-12 rounded-lg bg-primary text-base font-semibold text-primary-foreground hover:bg-primary/85"
                onClick={snap}
              >
                Snap
              </button>
            </div>
          )}

          {phase === 'live' && (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-muted-foreground">Throw it to</p>
              <div className="grid grid-flow-col gap-2">
                {sim.eligible.map((target, i) => (
                  <button
                    key={target}
                    type="button"
                    className="h-12 rounded-lg border bg-card text-base font-semibold hover:bg-accent"
                    onClick={() => throwTo(target)}
                    aria-keyshortcuts={String(i + 1)}
                  >
                    {sim.labels[target]}
                  </button>
                ))}
              </div>
            </div>
          )}

          {phase === 'flight' && (
            <p className="py-3 text-center text-sm">Ball&apos;s in the air…</p>
          )}

          {phase === 'call' && result != null && (
            <div className="flex flex-col gap-2">
              <p className="text-sm font-semibold">{outcomeLine(sim, result)}</p>
              <p className="text-sm text-muted-foreground">What was the coverage?</p>
              <div className="grid grid-cols-5 gap-2">
                {COVERAGES.map((coverage, i) => (
                  <button
                    key={coverage}
                    type="button"
                    className="h-11 rounded-lg border bg-card text-sm font-semibold hover:bg-accent"
                    onClick={() => call(coverage)}
                    aria-keyshortcuts={String(i)}
                  >
                    {COVERAGE_INFO[coverage].name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {phase === 'reveal' && record != null && (
            <Reveal
              record={record}
              sim={sim}
              coachNote={record.verdict.note}
              onWatch={watchAgain}
              onNext={() => onDone(record)}
              doneLabel={doneLabel}
            />
          )}
        </div>
      </div>
    </div>
  )
}

function PocketClock({ pressureT }: { pressureT: number }) {
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let frame = 0
    const tick = () => {
      const left = Math.max(0, 1 - clockState.tRef.current / pressureT)
      if (bar.current != null) bar.current.style.width = `${left * 100}%`
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [pressureT])
  return (
    <div
      className="w-32 rounded-lg bg-background/80 p-2 backdrop-blur"
      aria-label="Time in the pocket"
    >
      <p className="mb-1 text-xs text-muted-foreground">Pocket</p>
      <div className="h-2 overflow-hidden rounded bg-muted">
        <div ref={bar} className="h-full bg-primary" />
      </div>
    </div>
  )
}

function Reveal({
  record,
  sim,
  coachNote,
  onWatch,
  onNext,
  doneLabel,
}: {
  record: RoundRecord
  sim: ReturnType<typeof simulateSnap>
  coachNote?: string
  onWatch: () => void
  onNext: () => void
  doneLabel: string
}) {
  const info = COVERAGE_INFO[record.coverage]
  const { score, verdict } = record
  const best = sim.labels[verdict.best] ?? ''
  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-semibold">
          {info.name}. {score.call > 0 ? 'You called it.' : 'Not the coverage you called.'}
        </p>
        <p className="shrink-0 font-semibold tabular-nums">
          {score.total}/{SNAP_MAX}
        </p>
      </div>
      <p className="text-muted-foreground">{info.what}</p>
      <p>
        <span className={cn('font-semibold', verdict.right ? 'text-success' : 'text-warning')}>
          {verdict.right ? 'Right read.' : `The read was ${best}.`}
        </span>{' '}
        {verdict.source === 'coach' && coachNote ? `Coach: ${coachNote}` : info.beat}
      </p>
      <p className="text-xs text-muted-foreground">
        Catch {score.completion}, yards {score.yards}, read {score.read}, coverage {score.call}
      </p>
      <div className="mt-1 grid grid-cols-2 gap-2">
        <button
          type="button"
          className="h-11 rounded-lg border bg-card font-semibold hover:bg-accent"
          onClick={onWatch}
        >
          Watch it again
        </button>
        <button
          type="button"
          className="h-11 rounded-lg bg-primary font-semibold text-primary-foreground hover:bg-primary/85"
          onClick={onNext}
        >
          {doneLabel}
        </button>
      </div>
    </div>
  )
}
