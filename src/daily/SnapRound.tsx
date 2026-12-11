import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ballHeight,
  buildSnap,
  defenderAt,
  linemenAt,
  type Outcome,
  offenseAt,
  qbAt,
  reactAt,
  resolveThrow,
  sackOutcome,
  awayOutcome,
  type SnapSpec,
} from './engine'
import {
  COVERAGE_LESSON,
  COVERAGE_NAME,
  COVERAGES,
  type Coverage,
  FIELD_W,
  lerp,
  PROTECTION_NAME,
  type Protection,
  type Pt,
  type ThrowType,
} from './field'
import { headline, scoreSnap, type SnapResult } from './score'

type Phase = 'presnap' | 'live' | 'flight' | 'done' | 'replay'

const TOP = 34
const BOTTOM = -9
const sy = (d: number) => TOP - d

const SHELL_SAY = { 'two-high': 'two high', 'one-high': 'one high', zero: 'nobody deep' } as const

const chip =
  'h-10 rounded-lg border px-3 text-sm font-semibold focus-visible:focus-ring aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground hover:bg-accent aria-pressed:hover:bg-primary/85'

/**
 * One snap: read the defense, set the protection and call the coverage, then snap it
 * and throw before the rush gets there.
 */
export function SnapRound({
  spec,
  label,
  onDone,
  last,
}: {
  spec: SnapSpec
  label: string
  onDone: (result: SnapResult) => void
  last: boolean
}) {
  const [phase, setPhase] = useState<Phase>('presnap')
  const [protection, setProtection] = useState<Protection | null>(null)
  const [call, setCall] = useState<Coverage | null>(null)
  const [type, setType] = useState<ThrowType>('bullet')
  const [t, setT] = useState(0)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [release, setRelease] = useState(0)
  const [result, setResult] = useState<SnapResult | null>(null)
  const snap = useMemo(() => buildSnap(spec, protection ?? 'left'), [spec, protection])
  const clock = useRef({ start: 0, t: 0 })

  const end = outcome?.flight
    ? outcome.flight.t0 + outcome.flight.T + 0.6
    : outcome?.result === 'sack'
      ? snap.pressureT + 0.6
      : release + 0.4

  const finish = useCallback(
    (out: Outcome, at: number, thrown: { target: number; type: ThrowType } | null) => {
      setOutcome(out)
      setRelease(at)
      setResult(scoreSnap(snap, out, call, thrown))
      setPhase(out.flight ? 'flight' : 'done')
    },
    [snap, call],
  )

  const throwTo = useCallback(
    (target: number) => {
      if (phase !== 'live') return
      const at = clock.current.t
      finish(resolveThrow(snap, target, type, at), at, { target, type })
    },
    [phase, snap, type, finish],
  )

  const throwAway = useCallback(() => {
    if (phase !== 'live') return
    finish(awayOutcome(), clock.current.t, null)
  }, [phase, finish])

  const startSnap = useCallback(() => {
    if (phase !== 'presnap' || protection == null) return
    clock.current = { start: performance.now(), t: 0 }
    setPhase('live')
  }, [phase, protection])

  const replay = () => {
    clock.current = { start: performance.now(), t: 0 }
    setT(0)
    setPhase('replay')
  }

  // The clock: runs while the play is live, the ball is in the air, or on a replay.
  useEffect(() => {
    if (phase !== 'live' && phase !== 'flight' && phase !== 'replay') return
    let frame = 0
    const tick = (now: number) => {
      const time = (now - clock.current.start) / 1000
      clock.current.t = time
      if (phase === 'live' && time >= snap.pressureT) {
        clock.current.t = snap.pressureT
        setT(snap.pressureT)
        finish(sackOutcome(), snap.pressureT, null)
        return
      }
      if ((phase === 'flight' || phase === 'replay') && time >= end) {
        setT(end)
        setPhase('done')
        return
      }
      setT(time)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [phase, snap, end, finish])

  // Keys: space snaps or moves on, 1 to 5 throw, T switches the throw, A throws it away.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea')) return
      if (event.key === ' ') {
        event.preventDefault()
        if (phase === 'presnap') startSnap()
        else if (phase === 'done' && result != null) onDone(result)
      } else if (event.key === 't' || event.key === 'T') {
        setType((current) => (current === 'bullet' ? 'touch' : 'bullet'))
      } else if (event.key === 'a' || event.key === 'A') {
        throwAway()
      } else if (/^[1-5]$/.test(event.key)) {
        const target = snap.eligible[Number(event.key) - 1]
        if (target != null) throwTo(target)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [phase, result, snap, startSnap, throwAway, throwTo, onDone])

  const live = phase !== 'presnap'
  const shown = phase === 'presnap' ? 0 : t
  const flight = outcome?.flight ?? null
  const thrownAt = flight?.t0 ?? (outcome?.result === 'away' ? release : Infinity)
  const qb = qbAt(Math.min(shown, outcome?.result === 'sack' ? snap.pressureT : shown))

  const defenders = snap.defense.map((d, k) => {
    const at =
      flight && shown > flight.t0 ? reactAt(snap, k, flight, shown) : defenderAt(snap, k, shown)
    return { d, k, at }
  })

  let ball: { at: Pt; h: number } = { at: { x: qb.x + 0.6, d: qb.d + 0.3 }, h: 2 }
  if (flight && shown > flight.t0) {
    const u = Math.min(1, (shown - flight.t0) / flight.T)
    ball = { at: lerp(flight.from, flight.to, u), h: ballHeight(flight.type, u) }
    if (u >= 1) {
      if (outcome?.result === 'complete') {
        ball = { at: offenseAt(snap, flight.target, shown), h: 2 }
      } else if (outcome?.result === 'pick' && outcome.by != null) {
        ball = { at: defenderAt(snap, outcome.by, flight.t0 + flight.T), h: 2 }
      } else {
        ball = { at: flight.to, h: 0.3 }
      }
    }
  }
  const showBall = !(outcome?.result === 'away' && shown >= thrownAt)

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3 px-3 py-3">
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-semibold">{label}</span>
        <span className="text-muted-foreground">
          {ordinal(spec.down)} and {spec.distance}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${FIELD_W} ${TOP - BOTTOM}`}
        className="w-full touch-none rounded-xl border select-none"
        style={{ maxHeight: '58dvh' }}
        role="img"
        aria-label="The field from above. Your offense is at the bottom, moving up."
      >
        <rect x={0} y={0} width={FIELD_W} height={TOP - BOTTOM} className="fill-turf" />
        {Array.from({ length: 9 }, (_, i) => -5 + i * 5).map((d) => (
          <line
            key={d}
            x1={0}
            x2={FIELD_W}
            y1={sy(d)}
            y2={sy(d)}
            className="stroke-chalk"
            strokeOpacity={0.18}
            strokeWidth={0.12}
          />
        ))}
        <line
          x1={0}
          x2={FIELD_W}
          y1={sy(0)}
          y2={sy(0)}
          className="stroke-chalk"
          strokeOpacity={0.6}
          strokeWidth={0.18}
        />
        <line
          x1={0}
          x2={FIELD_W}
          y1={sy(spec.distance)}
          y2={sy(spec.distance)}
          className="stroke-gold"
          strokeWidth={0.22}
        />

        {/* Routes: the QB knows the play. */}
        {!live &&
          snap.offense.map((runner, i) =>
            runner.slot === 'RB' && snap.backIn ? null : (
              <polyline
                key={`r${i}`}
                points={[runner.start, ...runner.points].map((p) => `${p.x},${sy(p.d)}`).join(' ')}
                fill="none"
                className="stroke-chalk"
                strokeOpacity={0.45}
                strokeWidth={0.2}
                strokeDasharray="0.6 0.5"
              />
            ),
          )}

        {linemenAt(shown).map((p, i) => (
          <rect
            key={`ol${i}`}
            x={p.x - 0.7}
            y={sy(p.d) - 0.5}
            width={1.4}
            height={1}
            rx={0.2}
            className="fill-chalk"
            fillOpacity={0.85}
          />
        ))}

        {defenders.map(({ d, at }) => {
          const hot = live && d.role.kind === 'rush' && d.role.free
          return (
            <text
              key={d.id}
              x={at.x}
              y={sy(at.d)}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={1.7}
              fontWeight={800}
              className={hot ? 'fill-destructive' : 'fill-chalk'}
            >
              {d.label}
            </text>
          )
        })}

        <circle cx={qb.x} cy={sy(qb.d)} r={1} className="fill-primary" />
        <Label at={qb} text="Q" />

        {snap.offense.map((runner, i) => {
          const at = offenseAt(snap, i, shown)
          const key = snap.eligible.indexOf(i)
          return (
            <g key={runner.slot}>
              <circle cx={at.x} cy={sy(at.d)} r={1} className="fill-primary" />
              <Label at={at} text={runner.slot === 'RB' ? 'R' : runner.slot} />
              {key >= 0 && phase !== 'done' && phase !== 'replay' && (
                <text
                  x={at.x + 1.3}
                  y={sy(at.d) + 1.4}
                  fontSize={1}
                  className="fill-chalk"
                  fillOpacity={0.8}
                >
                  {key + 1}
                </text>
              )}
              {key >= 0 && phase === 'live' && (
                <circle
                  cx={at.x}
                  cy={sy(at.d)}
                  r={3.2}
                  fill="transparent"
                  className="cursor-pointer"
                  onPointerDown={() => throwTo(i)}
                />
              )}
            </g>
          )
        })}

        {showBall && (
          <g>
            <ellipse
              cx={ball.at.x}
              cy={sy(ball.at.d)}
              rx={0.45}
              ry={0.3}
              className="fill-shadow"
              fillOpacity={0.45}
            />
            <ellipse
              cx={ball.at.x}
              cy={sy(ball.at.d) - (ball.h - 2) * 0.35}
              rx={0.42 + ball.h * 0.03}
              ry={0.28 + ball.h * 0.02}
              className="fill-gold"
            />
          </g>
        )}
      </svg>

      {phase === 'presnap' && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Read the safeties and look for anyone walking up to blitz. Set the protection, call the
            coverage if you can, then snap it.
          </p>
          <Row title="Protection">
            {(['left', 'right', 'max'] as const).map((p) => (
              <button
                key={p}
                type="button"
                className={chip}
                aria-pressed={protection === p}
                onClick={() => setProtection(p)}
              >
                {PROTECTION_NAME[p]}
              </button>
            ))}
          </Row>
          <Row title="Coverage call, for 10 more points">
            {COVERAGES.map((c) => (
              <button
                key={c}
                type="button"
                className={chip}
                aria-pressed={call === c}
                onClick={() => setCall((current) => (current === c ? null : c))}
              >
                {COVERAGE_NAME[c]}
              </button>
            ))}
          </Row>
          <ThrowPicker type={type} onChange={setType} />
          <button
            type="button"
            disabled={protection == null}
            onClick={startSnap}
            className="h-12 rounded-lg bg-primary font-semibold text-primary-foreground hover:bg-primary/85 focus-visible:focus-ring disabled:opacity-50"
          >
            {protection == null ? 'Pick a protection to snap' : 'Snap it'}
          </button>
        </div>
      )}

      {phase === 'live' && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Tap a receiver to throw. Red is coming free.
          </p>
          <ThrowPicker type={type} onChange={setType} />
          <button
            type="button"
            onClick={throwAway}
            className="h-11 rounded-lg border bg-card font-semibold hover:bg-accent focus-visible:focus-ring"
          >
            Throw it away
          </button>
        </div>
      )}

      {(phase === 'done' || phase === 'flight' || phase === 'replay') && result != null && (
        <div className={`flex flex-col gap-2 ${phase === 'flight' ? 'invisible' : ''}`}>
          <p className="font-display text-2xl font-bold">{headline(result)}</p>
          <p className="text-sm">
            {result.total} points: the play {result.play}, coverage call {result.callPoints}, right
            read {result.readPoints}.
          </p>
          <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
            <li>
              It was {COVERAGE_NAME[spec.coverage]}
              {spec.disguise ? `, shown ${SHELL_SAY[snap.shellShown]} before the snap` : ''}.{' '}
              {COVERAGE_LESSON[spec.coverage]}
            </li>
            <li>
              {snap.freeRushers === 0
                ? `${PROTECTION_NAME[snap.protection]} picked up every rusher.`
                : `${snap.freeRushers === 1 ? 'One rusher' : `${snap.freeRushers} rushers`} came free against ${PROTECTION_NAME[snap.protection].toLowerCase()}.`}
            </li>
            <li>
              {result.read
                ? `Right read: ${result.answer}. ${result.why}`
                : `The read is ${result.key}, and the throw is ${result.answer}. ${result.why}`}
            </li>
          </ul>
          <div className="mt-1 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={replay}
              className="h-11 rounded-lg border bg-card font-semibold hover:bg-accent focus-visible:focus-ring"
            >
              Watch again
            </button>
            <button
              type="button"
              onClick={() => onDone(result)}
              className="h-11 rounded-lg bg-primary font-semibold text-primary-foreground hover:bg-primary/85 focus-visible:focus-ring"
            >
              {last ? 'See my score' : 'Next snap'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function Label({ at, text }: { at: Pt; text: string }) {
  return (
    <text
      x={at.x}
      y={sy(at.d)}
      textAnchor="middle"
      dominantBaseline="central"
      fontSize={1.1}
      fontWeight={800}
      className="pointer-events-none fill-primary-foreground"
    >
      {text}
    </text>
  )
}

function Row({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </span>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  )
}

function ThrowPicker({ type, onChange }: { type: ThrowType; onChange: (type: ThrowType) => void }) {
  return (
    <Row title="Throw">
      <button
        type="button"
        className={chip}
        aria-pressed={type === 'bullet'}
        onClick={() => onChange('bullet')}
      >
        Bullet: fast and low
      </button>
      <button
        type="button"
        className={chip}
        aria-pressed={type === 'touch'}
        onClick={() => onChange('touch')}
      >
        Touch: over the top
      </button>
    </Row>
  )
}

function ordinal(n: number): string {
  return n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`
}
