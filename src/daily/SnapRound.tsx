import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { distanceText, goalToGo, spotText } from './daily'
import { lineSnap, qbAt, type SnapSpec } from './engine'
import { type Arc, type Callout, Field } from './Field'
import { COVERAGE_NAME, type Pt } from './field'
import { catchSpot, type Grade, gradeSnap, separation, type SnapChoice, throwTo } from './grade'
import { GradePanel, TeachTape } from './GradePanel'
import {
  coverageOdds,
  type CoverageOdds,
  FORMATION_SAY,
  lookOf,
  lookText,
  ordinal,
  pctText,
  resultWords,
  teachSteps,
} from './teach'
import { conceptById, ROUTES } from './plays'
import { decidedAt, frameAt, playEnd, resultSpot } from './replay'
import { buzz, play, useFx, useReducedMotion } from './fx'
import { Cadence, Confetti, FxToggles, ResultStamp } from './motion'
import { soundFor, stampFor } from './stamp'
import { PocketView } from './PocketView'
import { eyesFocus, eyesOn, scanPlan } from './scan'
import type { SnapStats } from './results'
import { cx } from './cx'
import { Card, Chip, KeyCap, PillButton } from './ui'

type Phase = 'presnap' | 'live' | 'flight' | 'graded' | 'replay'

const sound = play

/** Words for the guided snaps, by phase. Missing phases fall back to the usual tips. */
export type CoachTips = Partial<Record<'presnap' | 'live' | 'graded', string>>

/**
 * One snap, one decision. Before the snap: down and distance and the odds on each coverage.
 * Snap it, watch the read, and tap one receiver. That tap is the throw, with the ball the
 * quarterback would put on it. The checkdown to the back and the throwaway are the other
 * two answers, one tap each.
 */
export function SnapRound({
  spec,
  index,
  total,
  last,
  helmet,
  stats,
  tips,
  onDone,
}: {
  spec: SnapSpec
  index: number
  total: number
  last: boolean
  helmet?: string
  /** Everyone else's numbers on this snap, once there are enough of them. */
  stats?: SnapStats | null
  tips?: CoachTips
  onDone: (choice: SnapChoice, grade: Grade) => void
}) {
  const [phase, setPhase] = useState<Phase>('presnap')
  const [t, setT] = useState(0)
  const [choice, setChoice] = useState<SnapChoice | null>(null)
  const [grade, setGrade] = useState<Grade | null>(null)
  const [teach, setTeach] = useState<number | null>(null)
  const snap = useMemo(() => lineSnap(spec), [spec])
  const odds = useMemo(() => coverageOdds(lookOf(spec)), [spec])
  const clock = useRef({ start: 0, t: 0 })
  const fx = useFx()
  const still = useReducedMotion()
  const [cadence, setCadence] = useState<'Set' | 'Hut' | null>(null)
  const timers = useRef<number[]>([])
  // The result sound and buzz fire once, when the ball arrives (or the quarterback goes down).
  const heard = useRef(false)
  // Set by the first decision, so a quick second tap in the same frame can't throw again.
  const decided = useRef(false)
  const concept = conceptById(spec.conceptId)
  const rb = snap.offense.findIndex((r) => r.slot === 'RB')
  const canCheckdown = rb >= 0 && snap.eligible.includes(rb)
  const receivers = useMemo(() => snap.eligible.filter((i) => i !== rb), [snap, rb])
  // In the pocket the eyes move through the reads on their own; a tap throws where they are.
  const plan = useMemo(() => scanPlan(snap, fx.level), [snap, fx.level])
  const scan = fx.view === 'pocket'

  const flight = grade?.outcome.flight ?? null
  const release = grade?.at ?? snap.pressureT
  const end = grade == null ? snap.pressureT : playEnd(snap, grade)

  const finish = useCallback(
    (play: SnapChoice['play']) => {
      if (decided.current) return
      decided.current = true
      const made: SnapChoice = { play }
      setChoice(made)
      const graded = gradeSnap(snap, made)
      setGrade(graded)
      heard.current = false
      if (play.kind === 'sack') {
        heard.current = true
        sound('sack')
        buzz([60, 40, 90])
      } else sound('throw')
      // A throw or a throwaway plays out on the field; a sack is already over.
      setPhase(play.kind === 'sack' ? 'graded' : 'flight')
    },
    [snap],
  )

  useEffect(() => () => timers.current.forEach((id) => window.clearTimeout(id)), [])

  // "Set", then "Hut!", then the ball moves: a beat to settle before the clock starts.
  const startSnap = useCallback(() => {
    if (phase !== 'presnap' || cadence != null) return
    const go = () => {
      clock.current = { start: performance.now(), t: 0 }
      setT(0)
      setPhase('live')
      buzz(25)
    }
    if (still) {
      sound('hut')
      go()
      return
    }
    setCadence('Set')
    sound('set')
    timers.current.push(
      window.setTimeout(() => {
        setCadence('Hut')
        sound('hut')
        go()
      }, 420),
      window.setTimeout(() => setCadence(null), 900),
    )
  }, [phase, cadence, still])

  // The one decision. Any of these ends the snap, so a second tap does nothing.
  const throwAt = useCallback(
    (i: number) => {
      if (phase !== 'live' || !snap.eligible.includes(i)) return
      finish(throwTo(snap, i, clock.current.t))
    },
    [phase, snap, finish],
  )

  const throwEyes = useCallback(() => {
    if (phase !== 'live') return
    const i = eyesOn(plan, clock.current.t)
    if (i != null) throwAt(i)
  }, [phase, plan, throwAt])

  const checkdown = useCallback(() => {
    if (canCheckdown) throwAt(rb)
  }, [canCheckdown, rb, throwAt])

  const throwAway = useCallback(() => {
    if (phase !== 'live') return
    finish({ kind: 'away', at: clock.current.t })
  }, [phase, finish])

  const replay = useCallback(() => {
    if (phase !== 'graded') return
    setTeach(null)
    heard.current = false
    clock.current = { start: performance.now(), t: 0 }
    setT(0)
    setPhase('replay')
  }, [phase])

  const next = useCallback(() => {
    if (phase === 'graded' && choice != null && grade != null) onDone(choice, grade)
  }, [phase, choice, grade, onDone])

  // The clock runs while the play is live, while the ball is in the air, and on a replay.
  useEffect(() => {
    if (phase !== 'live' && phase !== 'flight' && phase !== 'replay') return
    let frame = 0
    const tick = (now: number) => {
      const time = (now - clock.current.start) / 1000
      if (phase === 'live' && time >= snap.pressureT) {
        clock.current.t = snap.pressureT
        setT(snap.pressureT)
        finish({ kind: 'sack' })
        return
      }
      if (phase !== 'live' && time >= end) {
        setT(end)
        setPhase('graded')
        return
      }
      clock.current.t = time
      setT(time)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [phase, snap, end, finish])

  const steps = useMemo(
    () => (grade == null ? [] : teachSteps(snap, grade, lookText(snap), odds)),
    [snap, grade, odds],
  )

  // The keyboard, by phase.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('input, textarea, dialog[open]')
      )
        return
      const key = event.key.toLowerCase()
      if (phase === 'presnap') {
        if (key === ' ') {
          event.preventDefault()
          startSnap()
        }
      } else if (phase === 'live') {
        if (scan && key === ' ') {
          event.preventDefault()
          throwEyes()
        } else if (!scan && /^[1-4]$/.test(key)) {
          const i = receivers[Number(key) - 1]
          if (i != null) throwAt(i)
        } else if (key === 'c') checkdown()
        else if (key === 'a') throwAway()
      } else if (phase === 'graded') {
        if (teach != null) {
          if (key === 'arrowright' || key === ' ') {
            event.preventDefault()
            setTeach(teach >= steps.length - 1 ? null : teach + 1)
          } else if (key === 'arrowleft') setTeach(Math.max(0, teach - 1))
          else if (key === 'escape' || key === 'r') setTeach(null)
          return
        }
        if (key === ' ') {
          event.preventDefault()
          next()
        } else if (key === 'r') setTeach(0)
        else if (key === 'w') replay()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    phase,
    receivers,
    teach,
    steps.length,
    startSnap,
    throwAt,
    throwEyes,
    scan,
    checkdown,
    throwAway,
    next,
    replay,
  ])

  // ---------------------------------------------------------------- what the field shows

  const step = teach != null ? (steps[teach] ?? null) : null
  const shown =
    phase === 'presnap'
      ? 0
      : phase === 'graded'
        ? (step?.t ?? (grade?.outcome.result === 'sack' ? snap.pressureT : release))
        : t
  const moving = phase === 'flight' || phase === 'replay'
  // While the play runs out, every player and the ball follow the result: see replay.ts.
  const frame = moving && grade != null ? frameAt(snap, grade, shown) : null
  let ball: { at: Pt; h: number } | null = frame?.ball ?? null
  if (phase === 'live') {
    const qb = qbAt(shown)
    ball = { at: { x: qb.x + 0.6, d: qb.d + 0.3 }, h: 2 }
  }
  const sacked = grade?.outcome.result === 'sack' && shown >= snap.pressureT

  // The moment the play was decided: the catch, the pick, the ball hitting the turf.
  const decideT = grade == null ? null : decidedAt(snap, grade)
  const stamp = grade == null ? null : stampFor(grade)
  useEffect(() => {
    if (!moving || grade == null || decideT == null || heard.current || shown < decideT) return
    heard.current = true
    sound(soundFor(grade))
    const out = grade.outcome.result
    if (out === 'complete') buzz(grade.td ? [30, 40, 30, 40, 80] : 30)
    else if (out === 'pick') buzz([80, 50, 80])
  }, [moving, grade, decideT, shown])
  const burst =
    moving && decideT != null && stamp != null && stamp.tone !== 'neutral' && shown >= decideT
      ? { at: resultSpot(snap, grade as Grade), tone: stamp.tone, age: shown - decideT }
      : null
  // A short tail behind the ball while it is in the air.
  const trail: { at: Pt; h: number }[] = []
  if (moving && grade != null && ball != null && ball.h > 0.4) {
    for (let k = 1; k <= 5; k++) {
      const back = frameAt(snap, grade, Math.max(0, shown - k * 0.03)).ball
      if (back != null) trail.push(back)
    }
  }
  const pocket = scan && phase !== 'graded'
  // Where the quarterback looks: through the reads, then after the ball once it is out.
  let gaze: Pt | null = null
  let eyes: number | null = null
  if (pocket && phase !== 'presnap') {
    const until = moving ? Math.min(shown, release) : shown
    gaze = eyesFocus(snap, plan, until)
    if (phase === 'live') eyes = eyesOn(plan, shown)
    if (moving && flight != null && shown > release && gaze != null) {
      const u = Math.min(1, (shown - release) / 0.25)
      gaze = { x: gaze.x + (flight.to.x - gaze.x) * u, d: gaze.d + (flight.to.d - gaze.d) * u }
    }
  }
  const pressure = phase === 'live' ? 1 - shown / snap.pressureT : null
  const bigPlay = grade != null && (grade.td || grade.total >= 200)
  const shake =
    phase === 'graded' && (grade?.outcome.result === 'pick' || grade?.outcome.result === 'sack')
  const cam =
    still || pocket
      ? 'flat'
      : phase === 'presnap'
        ? 'presnap'
        : phase === 'live'
          ? 'live'
          : moving
            ? 'flight'
            : 'flat'

  const arcs: Arc[] = []
  const callouts: Callout[] = []
  if (phase === 'graded' && grade != null) {
    if ((step == null || step.read) && grade.best != null) {
      const spot = catchSpot(snap, grade.best.target, grade.best.type, grade.best.at)
      arcs.push({ from: spot.from, to: spot.to, tone: 'read', label: 'The read' })
    }
    const same = grade.best != null && flight != null && grade.best.target === flight.target
    if (step == null && flight != null && !same) {
      arcs.push({ from: flight.from, to: flight.to, tone: 'you', label: 'You' })
    }
    if (step == null) {
      const out = grade.outcome.result
      callouts.push({
        at: resultSpot(snap, grade),
        text: resultWords(grade),
        tone: out === 'complete' ? 'good' : out === 'pick' || out === 'sack' ? 'bad' : 'neutral',
      })
    }
  }

  const look =
    phase === 'presnap'
      ? { text: lookText(snap), tone: 'neutral' as const }
      : phase === 'live'
        ? { text: 'Live', tone: 'live' as const }
        : moving
          ? { text: phase === 'replay' ? 'Replay' : "Ball's out", tone: 'neutral' as const }
          : {
              text:
                COVERAGE_NAME[spec.coverage] + (spec.disguise ? ', rotated after the snap' : ''),
              tone: 'gold' as const,
            }

  const tip =
    step != null
      ? null
      : phase === 'presnap'
        ? (tips?.presnap ??
          (index === 0
            ? 'Know the sticks and the odds on the coverage, then tap Snap under your quarterback. You get one throw.'
            : 'Check the sticks and the odds, then snap it.'))
        : phase === 'live'
          ? (tips?.live ??
            (scan
              ? 'Your eyes move through the reads on their own. Tap the field the moment the man you are looking at is open.'
              : 'Receivers come open as they hit the ring at their break. Tap one, or press his number, and the ball is out.'))
          : phase === 'graded'
            ? (tips?.graded ?? null)
            : null

  const keyGroup: KeyGroup =
    phase === 'presnap' ? 'before' : phase === 'graded' ? 'after' : 'during'

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-4 px-3 py-3 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col gap-3">
        <div
          key={shake ? 'shake' : 'still'}
          className={cx(
            'relative overflow-hidden rounded-2xl border',
            pocket ? 'bg-background' : 'bg-turf',
            shake && 'dr-shake',
          )}
        >
          {pocket ? (
            <PocketView
              snap={snap}
              t={shown}
              showRoutes={phase === 'presnap'}
              breakRings={phase === 'live' || moving}
              pressure={pressure}
              onTap={phase === 'live' ? throwEyes : undefined}
              eyes={eyes}
              look={gaze}
              ball={ball}
              trail={trail}
              burst={burst}
              defenderPos={frame?.defense}
              offensePos={frame?.offense}
              qbDown={frame?.qbDown ?? sacked}
              linemen={fx.linemen}
              moving={phase === 'live' || moving}
              className="max-h-[60dvh]"
            />
          ) : (
            <div className="dr-camera" data-cam={cam}>
              <Field
                snap={snap}
                t={shown}
                showRoutes={phase === 'presnap' || step?.routes === true}
                pills={phase === 'presnap'}
                numbers={phase === 'live'}
                breakRings={phase === 'live' || moving || step?.routes === true}
                pressure={phase === 'live' ? 1 - shown / snap.pressureT : null}
                onTarget={phase === 'live' ? throwAt : undefined}
                selected={null}
                ball={ball}
                defenderPos={frame?.defense}
                offensePos={frame?.offense}
                qbDown={frame?.qbDown ?? sacked}
                zones={phase === 'graded' && (step == null || step.zones)}
                manLines={phase === 'graded' && step?.zones === true}
                deepRings={step?.deep === true}
                arcs={arcs}
                callouts={callouts}
                separation={
                  phase === 'graded' && step == null && grade?.type != null
                    ? (i) => separation(snap, i, release)
                    : undefined
                }
                highlight={step?.highlight ?? []}
                helmet={helmet}
                onSnap={phase === 'presnap' && cadence == null ? startSnap : undefined}
                trail={trail}
                burst={burst}
                linemen={fx.linemen}
                className="max-h-[60dvh]"
              />
            </div>
          )}
          {pressure != null && pressure < 0.4 && (
            <div
              className="dr-pressure pointer-events-none absolute inset-0"
              style={{ opacity: Math.min(1, (0.4 - pressure) / 0.3) }}
            />
          )}
          <Cadence word={cadence} />
          {pocket && phase === 'presnap' && cadence == null && (
            <div className="absolute inset-x-0 bottom-3 flex justify-center">
              <PillButton ring onClick={startSnap} keyHint="Space">
                Snap it
              </PillButton>
            </div>
          )}
          <div className="pointer-events-none absolute inset-x-2 top-2 flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              <Chip>
                Snap {index + 1}/{total}
              </Chip>
              <Chip>
                {ordinal(spec.down)} &amp; {distanceText(spec)}
              </Chip>
              <Chip>{spotText(spec)}</Chip>
            </div>
            <Chip tone={look.tone} wrap>
              {look.text}
            </Chip>
          </div>
          {phase === 'graded' && grade != null && step == null && stamp != null && (
            <>
              <ResultStamp
                key={`${spec.conceptId}-${index}`}
                text={stamp.text}
                tone={stamp.tone}
                big={stamp.big}
                points={grade.total}
              />
              {bigPlay && !still && <Confetti />}
            </>
          )}
        </div>

        <FxToggles className="justify-end" />

        {step != null && teach != null ? (
          <TeachTape
            step={step}
            index={teach}
            count={steps.length}
            onBack={() => setTeach(Math.max(0, teach - 1))}
            onNext={() => setTeach(teach >= steps.length - 1 ? null : teach + 1)}
            onClose={() => setTeach(null)}
          />
        ) : (
          tip != null && (
            <Card className="border-l-4 border-l-gold py-3 text-sm">
              <span className="font-semibold">Coach: </span>
              {tip}
            </Card>
          )
        )}

        {phase === 'presnap' && <OddsCard odds={odds} look={lookText(snap)} />}

        {phase === 'live' && (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-muted-foreground">
              {scan
                ? 'One throw. Tap the field to throw where your eyes are.'
                : 'One throw. Tap your man.'}
            </p>
            {/* On a phone the field is where you tap, so these sit under the other two. */}
            <div
              className={cx('order-last flex flex-wrap gap-1.5 sm:order-none', scan && 'hidden')}
            >
              {receivers.map((i, n) => {
                const runner = snap.offense[i]
                if (runner == null) return null
                return (
                  <button
                    key={runner.slot}
                    type="button"
                    onClick={() => throwAt(i)}
                    className="flex min-h-11 min-w-[4.5rem] flex-col items-start rounded-xl border bg-card px-3 py-1.5 text-left hover:bg-accent focus-visible:focus-ring"
                  >
                    <span className="flex items-center gap-1.5 text-sm font-bold">
                      {runner.slot} <KeyCap className="pointer-coarse:hidden">{n + 1}</KeyCap>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {ROUTES[runner.route].say}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <PillButton
                variant="outline"
                disabled={!canCheckdown}
                onClick={checkdown}
                keyHint="C"
              >
                {canCheckdown ? 'Check it down' : 'Back is blocking'}
              </PillButton>
              <PillButton variant="outline" onClick={throwAway} keyHint="A">
                Throw it away
              </PillButton>
            </div>
          </div>
        )}

        {phase === 'graded' && step == null && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-[auto_auto_1fr]">
            <PillButton variant="gold" onClick={() => setTeach(0)} keyHint="R">
              Teach tape
            </PillButton>
            <PillButton variant="outline" onClick={replay} keyHint="W">
              Watch again
            </PillButton>
            <PillButton className="col-span-2 sm:col-span-1" ring onClick={next} keyHint="Space">
              {last ? 'See my day' : 'Next snap'}
            </PillButton>
          </div>
        )}
      </div>

      <aside className="flex min-w-0 flex-col gap-3">
        {phase === 'graded' && grade != null ? (
          <GradePanel snap={snap} grade={grade} stats={stats ?? null} />
        ) : (
          <>
            <Card>
              <p className="font-display text-5xl leading-none font-black tracking-tight">
                {ordinal(spec.down)} &amp; {distanceText(spec)}
              </p>
              <p className="mt-1 text-lg font-semibold">{spotText(spec)}</p>
              <p className="mt-2 text-sm text-muted-foreground">
                {goalToGo(spec)
                  ? 'Goal to go: the goal line is the line to gain, and the field ends at the back of the end zone.'
                  : 'The gold line is the first down. Catch it past there to move the chains.'}
              </p>
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer font-semibold text-gold">
                  What does {ordinal(spec.down)} &amp; {distanceText(spec)} mean?
                </summary>
                <p className="mt-1 text-muted-foreground">
                  {goalToGo(spec)
                    ? `It is ${ordinal(spec.down)} down of 4, and the goal line is ${spec.distance} yards away. There is no 1st down to get short of it, so a touchdown is the only way to move the chains.`
                    : `It is ${ordinal(spec.down)} down of 4, with ${spec.distance} yards to go for a new set of downs. A catch past the gold line scores the 1st down points.`}
                </p>
              </details>
              <div className="mt-3 border-t pt-3 text-sm">
                <p className="font-semibold">{concept.name}</p>
                <p className="text-muted-foreground">
                  {FORMATION_SAY[concept.formation] ?? concept.formation}
                </p>
              </div>
              <div className="mt-3 border-t pt-3 text-sm">
                <p className="font-semibold">Their rush</p>
                <p className="text-muted-foreground">
                  {phase === 'presnap'
                    ? spec.blitz && spec.tell
                      ? 'Someone is walking up. The line slides to him, so the fifth rusher is picked up.'
                      : 'Four down linemen. Watch for anyone creeping up late.'
                    : snap.freeRushers > 0
                      ? 'A rusher is free. Get it out quick.'
                      : 'Everyone is picked up. The ring around you is your clock.'}
                </p>
              </div>
            </Card>
            <KeysCard active={keyGroup} canCheckdown={canCheckdown} scan={scan} />
          </>
        )}
      </aside>
    </div>
  )
}

function OddsCard({ odds, look }: { odds: readonly CoverageOdds[]; look: string }) {
  return (
    <Card className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
          Coverage odds
        </span>
        <span className="text-xs text-muted-foreground">{look}</span>
      </div>
      <ul className="flex flex-col gap-1">
        {odds.map((o, n) => (
          <li
            key={o.coverage}
            className="grid grid-cols-[5.5rem_minmax(0,1fr)_3.5rem] items-center gap-2 text-sm"
          >
            <span className={cx(n === 0 ? 'font-bold' : 'text-muted-foreground')}>
              {COVERAGE_NAME[o.coverage]}
            </span>
            <span className="h-2 overflow-hidden rounded-full bg-muted">
              <span
                className={cx('block h-full rounded-full', n === 0 ? 'bg-gold' : 'bg-primary/60')}
                style={{ width: `${Math.max(2, o.pct)}%` }}
              />
            </span>
            <span className="text-right tabular-nums">{pctText(o.pct)}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        Defenses can rotate after the snap, so the odds are a clue, not an answer.
      </p>
    </Card>
  )
}

type KeyGroup = 'before' | 'during' | 'after'

const KEYS: Record<KeyGroup, readonly (readonly [string, string])[]> = {
  before: [['Space', 'Snap']],
  during: [
    ['1 to 4', 'Throw to a receiver'],
    ['C', 'Check it down'],
    ['A', 'Throw it away'],
  ],
  after: [
    ['Space', 'Next snap'],
    ['R', 'Teach tape'],
    ['W', 'Watch again'],
    ['?', 'How to play'],
  ],
}

const SCAN_KEYS: readonly (readonly [string, string])[] = [
  ['Space', 'Throw where your eyes are'],
  ['C', 'Check it down'],
  ['A', 'Throw it away'],
]

const KEY_TITLES: readonly (readonly [KeyGroup, string])[] = [
  ['before', 'Before the snap'],
  ['during', 'During the play'],
  ['after', 'After the whistle'],
]

function KeysCard({
  active,
  canCheckdown,
  scan,
}: {
  active: KeyGroup
  canCheckdown: boolean
  scan: boolean
}) {
  return (
    <Card className="hidden flex-col gap-3 md:flex">
      <h2 className="text-sm font-bold">Your keys</h2>
      {KEY_TITLES.map(([id, title]) => (
        <div
          key={id}
          className={cx(
            'border-l-4 pl-3 transition-opacity',
            id === active ? 'border-l-gold' : 'border-l-transparent opacity-45',
          )}
        >
          <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">{title}</p>
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {(id === 'during' && scan ? SCAN_KEYS : KEYS[id]).map(([k, say]) =>
              k === 'C' && !canCheckdown ? null : (
                <li key={k} className="flex items-center justify-between gap-2">
                  <span>{say}</span>
                  <KeyCap>{k}</KeyCap>
                </li>
              ),
            )}
          </ul>
        </div>
      ))}
    </Card>
  )
}
