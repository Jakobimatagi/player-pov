import type { Snap } from './engine'
import { COVERAGE_LESSON, COVERAGE_NAME } from './field'
import {
  BUCKETS,
  type Grade,
  HINT_COST,
  PERFECT,
  PICK_POINTS,
  separationSeries,
  throwTable,
  type Verdict,
  VERDICT_SAY,
} from './grade'
import { mostThrown, type SnapStats } from './results'
import { cx } from './cx'
import type { TeachStep } from './teach'
import { Accordion, Card, Chip, KeyCap, PillButton, ScoreRow, SegmentedBar } from './ui'

/**
 * The grade for one snap: the verdict, the five buckets, the throw that scores 200, and the
 * film behind it. Everything shown comes from the grader; the "everyone else" line shows only
 * when enough people have played the snap.
 */

type ChipTone = Parameters<typeof Chip>[0]['tone']

const VERDICT_TONE: Record<Verdict, ChipTone> = {
  perfect: 'gold',
  'right-read': 'good',
  gamble: 'warn',
  'good-no-catch': 'info',
  'wrong-read': 'bad',
  checkdown: 'neutral',
  pick: 'bad',
  sack: 'bad',
  'smart-away': 'good',
  away: 'neutral',
}

const RESULT_SAY = {
  complete: 'Caught',
  breakup: 'Broken up',
  tipped: 'Tipped',
  pick: 'Picked',
  sack: 'Sacked',
  away: 'Away',
} as const

export function GradePanel({
  snap,
  grade,
  stats,
}: {
  snap: Snap
  grade: Grade
  stats: SnapStats | null
}) {
  const pick = grade.outcome.result === 'pick'
  const perfect = grade.total >= PERFECT
  const popular = stats != null ? mostThrown(stats) : null
  return (
    <div className="flex flex-col gap-3">
      <Card className={cx(perfect && 'border-gold')}>
        <div className="flex items-center justify-between gap-2">
          <Chip tone={VERDICT_TONE[grade.verdict]}>{VERDICT_SAY[grade.verdict]}</Chip>
          <span className="text-xs text-muted-foreground">{COVERAGE_NAME[grade.coverage]}</span>
        </div>
        <p className="mt-2 font-display text-5xl leading-none font-black tracking-tight tabular-nums">
          {grade.total > 0 ? `+${grade.total}` : grade.total}
          <span className="text-2xl text-muted-foreground"> / {PERFECT}</span>
        </p>
        <p className="mt-2 text-sm">{grade.coach}</p>
        <SegmentedBar
          className="mt-3"
          segments={BUCKETS.map((b) => ({
            label: b.label,
            value: b.max,
            tone: pick ? 'bg-muted' : grade.buckets[b.id].points > 0 ? b.tone : 'bg-muted',
            note: `${pick ? 0 : grade.buckets[b.id].points}/${b.max}`,
          }))}
        />
      </Card>

      <Card className="flex flex-col gap-3">
        {BUCKETS.map((b) => (
          <ScoreRow
            key={b.id}
            label={b.label}
            points={grade.buckets[b.id].points}
            max={b.max}
            tone={b.tone}
            why={grade.buckets[b.id].why}
            muted={pick}
          />
        ))}
        {grade.hinted && !pick && (
          <p className="text-sm text-warning">Hint used: minus {HINT_COST}.</p>
        )}
        {grade.checkdown && !pick && (
          <p className="text-xs text-muted-foreground">
            A checkdown tops out at 65, however well it goes.
          </p>
        )}
        {pick && (
          <p className="text-sm font-semibold text-destructive">
            A pick is {PICK_POINTS} and wipes everything else on the snap.
          </p>
        )}
      </Card>

      {perfect ? (
        <Card className="border-gold bg-gold/10 text-sm">
          <p className="font-display text-xl font-black text-gold">Perfect 200</p>
          <p className="mt-1">{grade.youSay}. Right read, right time, right ball.</p>
        </Card>
      ) : (
        <Card className="text-sm">
          <p className="text-xs font-bold tracking-wide text-gold uppercase">The 200 throw</p>
          <p className="mt-1 font-semibold">{grade.bestSay}</p>
          <p className="mt-1 text-muted-foreground">You: {grade.youSay}</p>
        </Card>
      )}

      {stats != null && (
        <Card className="text-sm">
          <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
            Everyone on this snap
          </p>
          <p className="mt-1">
            {Math.round((stats.perfect / Math.max(1, stats.players)) * 100)}% of {stats.players}{' '}
            players got the 200.
          </p>
          {popular != null && (
            <p className="text-muted-foreground">
              {popular.share}% went to{' '}
              {popular.target === 'away'
                ? 'throw it away'
                : popular.target === 'sack'
                  ? 'the sack'
                  : popular.target}
              .
            </p>
          )}
        </Card>
      )}

      <Accordion title="Why that's the read">
        <p>
          <span className="font-semibold">The key: </span>
          {grade.key}
        </p>
        <p className="mt-1 text-muted-foreground">{grade.why}</p>
        <p className="mt-2 text-muted-foreground">{COVERAGE_LESSON[grade.coverage]}</p>
      </Accordion>

      <Accordion title="Every throw you had">
        <ThrowTable snap={snap} grade={grade} />
      </Accordion>

      <Accordion title="Film room: who was open">
        <SeparationChart snap={snap} grade={grade} />
      </Accordion>
    </div>
  )
}

function ThrowTable({ snap, grade }: { snap: Snap; grade: Grade }) {
  const rows = throwTable(snap, grade)
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead className="text-muted-foreground">
          <tr>
            <th className="py-1 pr-2 font-semibold">Receiver</th>
            <th className="py-1 pr-2 font-semibold">Ball</th>
            <th className="py-1 pr-2 font-semibold">Then</th>
            <th className="py-1 pr-2 text-right font-semibold">1st</th>
            <th className="py-1 pr-2 text-right font-semibold">20+</th>
            <th className="py-1 text-right font-semibold">Pick</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.slot} className={cx('border-t', r.isBest && 'text-gold')}>
              <td className="py-1.5 pr-2 font-semibold">
                {r.slot} <span className="font-normal text-muted-foreground">{r.route}</span>
                {r.isYou && (
                  <Chip className="ml-1" tone="info">
                    you
                  </Chip>
                )}
              </td>
              <td className="py-1.5 pr-2 capitalize">{r.ball}</td>
              <td className="py-1.5 pr-2">
                {RESULT_SAY[r.ifThrown.result]}
                {r.ifThrown.result === 'complete' ? ` +${r.ifThrown.yards}` : ''}
              </td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{r.firstPct}%</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{r.bigPct}%</td>
              <td
                className={cx(
                  'py-1.5 text-right tabular-nums',
                  r.pickPct > 0 && 'text-destructive',
                )}
              >
                {r.pickPct}%
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-muted-foreground">
        "Then" is that throw at the moment you let it go. The percentages count every moment you
        could have thrown to him with the better ball.
      </p>
    </div>
  )
}

/** Yards between each receiver and the nearest defender, across the play. */
function SeparationChart({ snap, grade }: { snap: Snap; grade: Grade }) {
  const W = 300
  const H = 120
  const maxT = snap.pressureT
  const maxSep = 8
  const x = (t: number) => (t / Math.max(0.1, maxT)) * W
  const y = (s: number) => H - (Math.min(maxSep, s) / maxSep) * H
  const lines = snap.eligible.map((i) => {
    const series = separationSeries(snap, i)
    const d = series
      .map((p, n) => `${n === 0 ? 'M' : 'L'}${x(p.t).toFixed(1)},${y(p.sep).toFixed(1)}`)
      .join(' ')
    return { i, slot: snap.offense[i]?.slot ?? '', d, last: series.at(-1) }
  })
  return (
    <div>
      <svg
        viewBox={`-4 -4 ${W + 34} ${H + 20}`}
        className="w-full"
        role="img"
        aria-label="Separation by receiver over the play"
      >
        <rect x={0} y={y(maxSep)} width={W} height={y(3) - y(maxSep)} className="fill-success/10" />
        <rect x={0} y={y(3)} width={W} height={y(1.5) - y(3)} className="fill-warning/10" />
        <rect x={0} y={y(1.5)} width={W} height={H - y(1.5)} className="fill-destructive/10" />
        {grade.at != null && (
          <line
            x1={x(grade.at)}
            x2={x(grade.at)}
            y1={0}
            y2={H}
            className="stroke-primary"
            strokeDasharray="3 3"
          />
        )}
        {lines.map((l) => {
          const best = grade.best?.target === l.i
          const you = grade.slot === l.slot && grade.type != null
          return (
            <g key={l.i}>
              <path
                d={l.d}
                className={cx(
                  'fill-none',
                  best ? 'stroke-gold' : you ? 'stroke-primary' : 'stroke-muted-foreground/60',
                )}
                strokeWidth={best || you ? 2.4 : 1.2}
              />
              {l.last != null && (
                <text
                  x={W + 3}
                  y={y(l.last.sep) + 3}
                  className="fill-foreground text-[9px] font-semibold"
                >
                  {l.slot}
                </text>
              )}
            </g>
          )
        })}
        <text x={0} y={H + 13} className="fill-muted-foreground text-[9px]">
          Snap
        </text>
        <text x={W} y={H + 13} textAnchor="end" className="fill-muted-foreground text-[9px]">
          Rush gets home
        </text>
      </svg>
      <p className="mt-1 text-xs text-muted-foreground">
        Green is open, 3 yards or more. Amber is tight. Red is covered. Gold is the read
        {grade.at != null ? ', and the dashed line is when you threw' : ''}.
      </p>
    </div>
  )
}

export function TeachTape({
  step,
  index,
  count,
  onBack,
  onNext,
  onClose,
}: {
  step: TeachStep
  index: number
  count: number
  onBack: () => void
  onNext: () => void
  onClose: () => void
}) {
  return (
    <Card className="border-gold">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-bold tracking-wide text-gold uppercase">
          Teach tape {index + 1}/{count}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 rounded-full px-2 text-xs text-muted-foreground hover:text-foreground focus-visible:focus-ring"
        >
          Close <KeyCap>Esc</KeyCap>
        </button>
      </div>
      <p className="mt-1 font-display text-2xl font-black tracking-tight">{step.title}</p>
      <p className="mt-1 text-sm">{step.body}</p>
      <div className="mt-3 flex gap-2">
        <PillButton variant="outline" size="sm" disabled={index === 0} onClick={onBack} keyHint="←">
          Back
        </PillButton>
        <PillButton size="sm" onClick={onNext} keyHint="→">
          {index >= count - 1 ? 'Done' : 'Next'}
        </PillButton>
      </div>
    </Card>
  )
}
