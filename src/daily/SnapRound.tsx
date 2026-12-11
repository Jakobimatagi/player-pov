import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { spotText } from './daily'
import { ballHeight, defenderAt, lineSnap, offenseAt, qbAt, reactAt, type SnapSpec } from './engine'
import { type Arc, type Callout, Field } from './Field'
import { COVERAGE_NAME, lerp, type Pt } from './field'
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
import type { SnapStats } from './results'
import { cx } from './cx'
import { Card, Chip, KeyCap, PillButton } from './ui'

type Phase = 'presnap' | 'live' | 'flight' | 'graded' | 'replay'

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
  // Set by the first decision, so a quick second tap in the same frame can't throw again.
  const decided = useRef(false)
  const concept = conceptById(spec.conceptId)
  const rb = snap.offense.findIndex((r) => r.slot === 'RB')
  const canCheckdown = rb >= 0 && snap.eligible.includes(rb)
  const receivers = useMemo(() => snap.eligible.filter((i) => i !== rb), [snap, rb])

  const flight = grade?.outcome.flight ?? null
  const release = grade?.at ?? snap.pressureT
  const end = flight
    ? flight.t0 + flight.T + 0.7
    : grade?.outcome.result === 'sack'
      ? snap.pressureT + 0.6
      : release + 0.5

  const finish = useCallback(
    (play: SnapChoice['play']) => {
      if (decided.current) return
      decided.current = true
      const made: SnapChoice = { play }
      setChoice(made)
      setGrade(gradeSnap(snap, made))
      setPhase(play.kind === 'throw' ? 'flight' : 'graded')
    },
    [snap],
  )

  const startSnap = useCallback(() => {
    if (phase !== 'presnap') return
    clock.current = { start: performance.now(), t: 0 }
    setT(0)
    setPhase('live')
  }, [phase])

  // The one decision. Any of these ends the snap, so a second tap does nothing.
  const throwAt = useCallback(
    (i: number) => {
      if (phase !== 'live' || !snap.eligible.includes(i)) return
      finish(throwTo(snap, i, clock.current.t))
    },
    [phase, snap, finish],
  )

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
        if (/^[1-4]$/.test(key)) {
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
  const inAir = moving && flight != null && shown > flight.t0
  const defenderPos =
    inAir && flight != null ? (k: number) => reactAt(snap, k, flight, shown) : undefined

  let ball: { at: Pt; h: number } | null = null
  const thrownAway = grade?.outcome.result === 'away' && shown >= release
  if (phase !== 'presnap' && phase !== 'graded' && !thrownAway) {
    const qb = qbAt(shown)
    ball = { at: { x: qb.x + 0.6, d: qb.d + 0.3 }, h: 2 }
    if (flight != null && shown > flight.t0) {
      const u = Math.min(1, (shown - flight.t0) / flight.T)
      ball = { at: lerp(flight.from, flight.to, u), h: ballHeight(flight.type, u) }
      if (u >= 1) {
        const out = grade?.outcome
        ball =
          out?.result === 'complete'
            ? { at: offenseAt(snap, flight.target, shown), h: 2 }
            : out?.result === 'pick' && out.by != null
              ? { at: defenderAt(snap, out.by, flight.t0 + flight.T), h: 2 }
              : { at: flight.to, h: 0.3 }
      }
    }
  }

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
        at: flight?.to ?? qbAt(release),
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
          ? { text: "Ball's out", tone: 'neutral' as const }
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
            'Receivers come open as they hit the ring at their break. Tap one, or press his number, and the ball is out.')
          : phase === 'graded'
            ? (tips?.graded ?? null)
            : null

  const keyGroup: KeyGroup =
    phase === 'presnap' ? 'before' : phase === 'graded' ? 'after' : 'during'

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-4 px-3 py-3 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="relative overflow-hidden rounded-2xl border bg-turf">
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
            defenderPos={defenderPos}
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
            onSnap={phase === 'presnap' ? startSnap : undefined}
            className="max-h-[60dvh]"
          />
          <div className="pointer-events-none absolute inset-x-2 top-2 flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              <Chip>
                Snap {index + 1}/{total}
              </Chip>
              <Chip>
                {ordinal(spec.down)} &amp; {spec.distance}
              </Chip>
              <Chip>{spotText(spec)}</Chip>
            </div>
            <Chip tone={look.tone} wrap>
              {look.text}
            </Chip>
          </div>
          {phase === 'graded' && grade != null && step == null && (
            <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
              <span
                className={cx(
                  'rounded-full px-4 py-1.5 font-display text-2xl font-black tracking-tight shadow-lg',
                  grade.outcome.result === 'pick'
                    ? 'bg-destructive text-background'
                    : grade.total >= 200
                      ? 'bg-gold text-background'
                      : 'bg-background/90 text-foreground',
                )}
              >
                {grade.total > 0 ? `+${grade.total}` : grade.total}
              </span>
            </div>
          )}
        </div>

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
            <p className="text-sm text-muted-foreground">One throw. Tap your man.</p>
            {/* On a phone the field is where you tap, so these sit under the other two. */}
            <div className="order-last flex flex-wrap gap-1.5 sm:order-none">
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
                {ordinal(spec.down)} &amp; {spec.distance}
              </p>
              <p className="mt-1 text-lg font-semibold">{spotText(spec)}</p>
              <p className="mt-2 text-sm text-muted-foreground">
                The gold line is the first down. Catch it past there to move the chains.
              </p>
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer font-semibold text-gold">
                  What does {ordinal(spec.down)} &amp; {spec.distance} mean?
                </summary>
                <p className="mt-1 text-muted-foreground">
                  It is {ordinal(spec.down)} down of 4, with {spec.distance} yards to go for a new
                  set of downs. A catch past the gold line scores the 1st down points.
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
            <KeysCard active={keyGroup} canCheckdown={canCheckdown} />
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

const KEY_TITLES: readonly (readonly [KeyGroup, string])[] = [
  ['before', 'Before the snap'],
  ['during', 'During the play'],
  ['after', 'After the whistle'],
]

function KeysCard({ active, canCheckdown }: { active: KeyGroup; canCheckdown: boolean }) {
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
            {KEYS[id].map(([k, say]) =>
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
