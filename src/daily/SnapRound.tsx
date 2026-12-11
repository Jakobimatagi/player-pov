import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { spotText } from './daily'
import {
  ballHeight,
  buildSnap,
  defenderAt,
  offenseAt,
  qbAt,
  reactAt,
  type SnapSpec,
} from './engine'
import { type Arc, type Callout, Field } from './Field'
import {
  COVERAGE_NAME,
  COVERAGES,
  type Coverage,
  lerp,
  PROTECTION_NAME,
  type Protection,
  type Pt,
  type ThrowType,
} from './field'
import { betterBall, catchSpot, type Grade, gradeSnap, separation, type SnapChoice } from './grade'
import { GradePanel, TeachTape } from './GradePanel'
import { couldBe, FORMATION_SAY, lookText, ordinal, resultWords, teachSteps } from './teach'
import { conceptById, ROUTES } from './plays'
import type { SnapStats } from './results'
import { cx } from './cx'
import { Card, Chip, KeyCap, PillButton } from './ui'

type Phase = 'presnap' | 'live' | 'paused' | 'flight' | 'graded' | 'replay'

/** Words for the guided snaps, by phase. Missing phases fall back to the usual tips. */
export type CoachTips = Partial<Record<'presnap' | 'live' | 'paused' | 'graded', string>>

const PROTECTION_KEYS: Record<Protection, string> = { left: 'L', right: 'R', max: 'M' }

/**
 * One snap, from the pre-snap read to the grade. Tap a receiver and the play pauses so you
 * can pick the ball; the checkdown to the back is always a button away.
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
  const [protection, setProtection] = useState<Protection | null>(null)
  const [call, setCall] = useState<Coverage | null>(null)
  const [hinted, setHinted] = useState(false)
  const [t, setT] = useState(0)
  const [target, setTarget] = useState<number | null>(null)
  const [choice, setChoice] = useState<SnapChoice | null>(null)
  const [grade, setGrade] = useState<Grade | null>(null)
  const [teach, setTeach] = useState<number | null>(null)
  const snap = useMemo(() => buildSnap(spec, protection ?? 'left'), [spec, protection])
  const clock = useRef({ start: 0, t: 0 })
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
      if (protection == null) return
      const made: SnapChoice = { protection, call, hinted, play }
      setChoice(made)
      setGrade(gradeSnap(snap, made))
      setTarget(null)
      setPhase(play.kind === 'throw' ? 'flight' : 'graded')
    },
    [protection, call, hinted, snap],
  )

  const startSnap = useCallback(() => {
    if (phase !== 'presnap' || protection == null) return
    clock.current = { start: performance.now(), t: 0 }
    setT(0)
    setPhase('live')
  }, [phase, protection])

  const pause = useCallback(
    (i: number) => {
      if (phase !== 'live' && phase !== 'paused') return
      if (!snap.eligible.includes(i)) return
      setTarget(i)
      setPhase('paused')
    },
    [phase, snap],
  )

  const resume = useCallback(() => {
    clock.current.start = performance.now() - clock.current.t * 1000
  }, [])

  const throwIt = useCallback(
    (type: ThrowType) => {
      if (phase !== 'paused' || target == null) return
      resume()
      finish({ kind: 'throw', target, type, at: clock.current.t, checkdown: target === rb })
    },
    [phase, target, rb, resume, finish],
  )

  const checkdown = useCallback(() => {
    if ((phase !== 'live' && phase !== 'paused') || !canCheckdown) return
    const at = clock.current.t
    resume()
    finish({ kind: 'throw', target: rb, type: betterBall(snap, rb, at).type, at, checkdown: true })
  }, [phase, canCheckdown, rb, snap, resume, finish])

  const throwAway = useCallback(() => {
    if (phase !== 'live' && phase !== 'paused') return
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
    () => (grade == null ? [] : teachSteps(snap, grade, lookText(snap), couldBe(snap))),
    [snap, grade],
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
        } else if (key === 'l') setProtection('left')
        else if (key === 'r') setProtection('right')
        else if (key === 'm') setProtection('max')
        else if (key === 'h') setHinted(true)
        else if (/^[1-7]$/.test(key) && !hinted) {
          const c = COVERAGES[Number(key) - 1]
          if (c != null) setCall((current) => (current === c ? null : c))
        }
      } else if (phase === 'live' || phase === 'paused') {
        if (/^[1-4]$/.test(key)) {
          const i = receivers[Number(key) - 1]
          if (i != null) pause(i)
        } else if (key === 'c') checkdown()
        else if (key === 'a') throwAway()
        else if (key === 'b') throwIt('bullet')
        else if (key === 't') throwIt('touch')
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
    hinted,
    receivers,
    teach,
    steps.length,
    startSnap,
    pause,
    checkdown,
    throwAway,
    throwIt,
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
        : phase === 'paused'
          ? { text: 'Paused: bullet or touch?', tone: 'gold' as const }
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
            ? 'Read the safeties, set the protection, call the coverage if you see it, then press Space to snap.'
            : 'Read the safeties and anyone walking up. Set the protection, call it, then snap it.'))
        : phase === 'live'
          ? (tips?.live ??
            'Receivers come open as they hit the ring at their break. Tap one, or press his number, to pause.')
          : phase === 'paused'
            ? (tips?.paused ??
              'Bullet is fast and flat. Touch puts air under it, over the defender underneath.')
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
            numbers={phase === 'live' || phase === 'paused'}
            breakRings={phase === 'live' || phase === 'paused' || moving || step?.routes === true}
            pressure={phase === 'live' || phase === 'paused' ? 1 - shown / snap.pressureT : null}
            onTarget={phase === 'live' || phase === 'paused' ? pause : undefined}
            selected={phase === 'paused' ? target : null}
            ball={ball}
            defenderPos={defenderPos}
            zones={phase === 'graded' && (step == null || step.zones)}
            manLines={phase === 'graded' && step?.zones === true}
            deepRings={(phase === 'presnap' && hinted) || step?.deep === true}
            arcs={arcs}
            callouts={callouts}
            separation={
              phase === 'graded' && step == null && grade?.type != null
                ? (i) => separation(snap, i, release)
                : undefined
            }
            highlight={step?.highlight ?? []}
            helmet={helmet}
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
            <Chip tone={look.tone}>{look.text}</Chip>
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

        {phase === 'presnap' && (
          <div className="flex flex-col gap-3">
            <Group
              title="Protection"
              hint="Where the line slides. Leave a blitzer free and he comes clean."
            >
              {(['left', 'right', 'max'] as const).map((p) => (
                <Toggle
                  key={p}
                  on={protection === p}
                  onClick={() => setProtection(p)}
                  keyHint={PROTECTION_KEYS[p]}
                >
                  {PROTECTION_NAME[p]}
                </Toggle>
              ))}
            </Group>
            <Group title="Call the coverage" hint="The right call is worth 20.">
              {COVERAGES.map((c, i) => (
                <Toggle
                  key={c}
                  on={call === c}
                  disabled={hinted}
                  onClick={() => setCall((current) => (current === c ? null : c))}
                  keyHint={String(i + 1)}
                >
                  {COVERAGE_NAME[c]}
                </Toggle>
              ))}
            </Group>
            <div className="flex flex-wrap items-center gap-2">
              <PillButton
                variant="gold"
                size="sm"
                disabled={hinted}
                onClick={() => setHinted(true)}
                keyHint="H"
              >
                {hinted ? `It's ${COVERAGE_NAME[spec.coverage]}` : 'Hint, costs 50'}
              </PillButton>
              {hinted && (
                <span className="text-xs text-muted-foreground">
                  The deep defenders are ringed. No points for the call this snap.
                </span>
              )}
            </div>
            <PillButton
              size="lg"
              className="w-full"
              ring={protection != null}
              disabled={protection == null}
              onClick={startSnap}
              keyHint="Space"
            >
              {protection == null ? 'Set the protection first' : 'Snap it'}
            </PillButton>
          </div>
        )}

        {(phase === 'live' || phase === 'paused') && (
          <div className="flex flex-col gap-2">
            {phase === 'paused' && target != null && (
              <>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-muted-foreground">Throwing to</span>
                  <Chip tone="gold">
                    {snap.offense[target]?.slot} on the{' '}
                    {ROUTES[snap.offense[target]?.route ?? 'go'].say}
                  </Chip>
                  <span className="text-xs text-muted-foreground">
                    Tap another receiver to switch.
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <BallCard type="bullet" onClick={() => throwIt('bullet')} />
                  <BallCard type="touch" onClick={() => throwIt('touch')} />
                </div>
              </>
            )}
            <div className="flex flex-wrap gap-1.5">
              {receivers.map((i, n) => {
                const runner = snap.offense[i]
                if (runner == null) return null
                return (
                  <button
                    key={runner.slot}
                    type="button"
                    onClick={() => pause(i)}
                    className={cx(
                      'flex min-w-[4.5rem] flex-col items-start rounded-xl border px-3 py-1.5 text-left focus-visible:focus-ring',
                      target === i ? 'border-gold bg-gold/10' : 'bg-card hover:bg-accent',
                    )}
                  >
                    <span className="flex items-center gap-1.5 text-sm font-bold">
                      {runner.slot} <KeyCap>{n + 1}</KeyCap>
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
          <div className="grid grid-cols-[auto_auto_1fr] gap-2">
            <PillButton variant="gold" onClick={() => setTeach(0)} keyHint="R">
              Teach tape
            </PillButton>
            <PillButton variant="outline" onClick={replay} keyHint="W">
              Watch again
            </PillButton>
            <PillButton ring onClick={next} keyHint="Space">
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
                <p className="font-semibold">This look can be</p>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {couldBe(snap).map((c) => (
                    <Chip key={c} tone={hinted && c === spec.coverage ? 'gold' : 'neutral'}>
                      {COVERAGE_NAME[c]}
                    </Chip>
                  ))}
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Defenses can rotate after the snap, so the look is a clue, not an answer.
                </p>
              </div>
              <div className="mt-3 border-t pt-3 text-sm">
                <p className="font-semibold">Their rush</p>
                <p className="text-muted-foreground">
                  {phase === 'presnap'
                    ? spec.blitz && spec.tell
                      ? 'Someone is walking up. Expect a fifth rusher and slide to him.'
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

function Group({
  title,
  hint,
  children,
}: {
  title: string
  hint: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
          {title}
        </span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  )
}

function Toggle({
  on,
  onClick,
  disabled,
  keyHint,
  children,
}: {
  on: boolean
  onClick: () => void
  disabled?: boolean
  keyHint: string
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'inline-flex h-10 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold focus-visible:focus-ring disabled:opacity-45',
        on ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-accent',
      )}
    >
      {children}
      <KeyCap>{keyHint}</KeyCap>
    </button>
  )
}

function BallCard({ type, onClick }: { type: ThrowType; onClick: () => void }) {
  const bullet = type === 'bullet'
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-start gap-1 rounded-2xl border-2 border-gold/60 bg-card p-4 text-left hover:bg-gold/10 focus-visible:focus-ring"
    >
      <span className="flex w-full items-center justify-between">
        <span className="font-display text-3xl font-black tracking-tight">
          {bullet ? 'Bullet' : 'Touch'}
        </span>
        <KeyCap className="text-sm">{bullet ? 'B' : 'T'}</KeyCap>
      </span>
      <svg viewBox="0 0 60 16" className="h-4 w-24 text-gold" aria-hidden>
        {bullet ? (
          <path d="M2 12 L56 10" className="fill-none stroke-current" strokeWidth={2} />
        ) : (
          <path d="M2 14 Q29 -6 56 12" className="fill-none stroke-current" strokeWidth={2} />
        )}
      </svg>
      <span className="text-sm text-muted-foreground">
        {bullet
          ? 'Fast and flat. Beats a defender closing from behind.'
          : 'Air under it, over the defender underneath.'}
      </span>
    </button>
  )
}

type KeyGroup = 'before' | 'during' | 'after'

const KEYS: Record<KeyGroup, readonly (readonly [string, string])[]> = {
  before: [
    ['L R M', 'Set the protection'],
    ['1 to 7', 'Call the coverage'],
    ['H', 'Hint, costs 50'],
    ['Space', 'Snap'],
  ],
  during: [
    ['1 to 4', 'Pause on a receiver'],
    ['B', 'Bullet'],
    ['T', 'Touch'],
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
