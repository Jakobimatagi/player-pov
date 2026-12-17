import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createRng,
  dailySnaps,
  dayKey,
  dayNumber,
  guidedSnap,
  hashSeed,
  practiceSnap,
  previousDay,
  SNAPS_PER_DAY,
} from './daily'
import type { SnapSpec } from './engine'
import { Field } from './Field'
import { COVERAGE_NAME, type Coverage } from './field'
import {
  BUCKETS,
  catchSpot,
  CHECKDOWN_CAP,
  dayLine,
  dotTone,
  type Grade,
  medalFor,
  oneLiner,
  passerRating,
  PERFECT,
  PERFECT_RATING,
  PICK_POINTS,
  rankFor,
  type SnapChoice,
  snapFor,
  VERDICT_SAY,
} from './grade'
import {
  countdownText,
  type DayRecordV2,
  LOCKER,
  type LockerId,
  loadPrefs,
  loadRecord,
  msToMidnight,
  nextUnlock,
  type PlayedSnap,
  type Prefs,
  replayDay,
  saveRecord,
  savePrefs,
  type Season,
  season,
  shareTextV2,
  summarize,
} from './record'
import {
  averagePoints,
  type DayStats,
  fetchDayStats,
  snapStats,
  submitDay,
  topPercent,
} from './results'
import { type CoachTips, SnapRound } from './SnapRound'
import { cx } from './cx'
import { useCountUp } from './countUp'
import { play } from './fx'
import { Confetti, FxToggles } from './motion'
import { Card, Chip, Emblem, Helmet, KeyCap, PillButton, ResultDots } from './ui'

type View =
  | { kind: 'landing' }
  | { kind: 'play'; day: string; late: boolean }
  | { kind: 'final'; day: string }
  | { kind: 'locker' }
  | { kind: 'guided'; n: number }
  | { kind: 'practice'; n: number; spec: SnapSpec }

const DATE_SAY = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  month: 'short',
  day: 'numeric',
})

function dateSay(day: string): string {
  return DATE_SAY.format(new Date(`${day}T12:00:00`))
}

// ---------------------------------------------------------------- the guided snaps

const GUIDED: readonly { coverage: Coverage; tips: CoachTips }[] = [
  {
    coverage: 'cover3',
    tips: {
      presnap:
        'One safety deep in the middle: the odds lean Cover 3, three deep and four underneath. Tap Snap under your quarterback.',
      live: 'Cover 3 is soft underneath and outside. When a receiver hits the ring at his break, tap him. That tap is the throw.',
      graded:
        'That is a grade: three buckets that add up to 200. Open the teach tape to walk through it, or go on to the next snap.',
    },
  },
  {
    coverage: 'cover2',
    tips: {
      presnap:
        'Two safeties deep, corners sitting short: that leans Cover 2. The hole is between the corner and the safety.',
      live: 'Find the receiver settling in the hole on the sideline, behind the corner and in front of the safety.',
    },
  },
  {
    coverage: 'cover1',
    tips: {
      presnap:
        'One deep, corners tight on the receivers: the odds say man. If a backer walks up, the line slides to him.',
      live: 'In man, look for the route that breaks away from his defender. The ring at the break is when.',
    },
  },
  {
    coverage: 'cover4',
    tips: {
      presnap:
        'Two deep and the corners deep too: four deep, three under. Quarters takes away the deep ball.',
      live: 'Quarters gives you the short stuff. If nothing is there, C checks it down to the back.',
    },
  },
  {
    coverage: 'cover0',
    tips: {
      presnap:
        'Nobody deep. Everyone else is coming or in man. Often more rushers than blockers, so the ball has to come out fast.',
      live: 'No help behind anyone. The first receiver to win gets the ball, now.',
      graded: "That's the guided snaps done. Today's five are waiting.",
    },
  },
]

/** How many recent practice snaps the next one steers clear of. */
const PRACTICE_MEMORY = 40

function guidedSpec(n: number): SnapSpec {
  const step = GUIDED[n] ?? GUIDED[0]
  const rng = createRng(hashSeed(`daily-read-2d:guided:${n}`))
  return { ...guidedSnap(rng, step?.coverage ?? 'cover3'), disguise: false }
}

function isDone(record: DayRecordV2 | null | undefined): boolean {
  return record != null && record.choices.length >= SNAPS_PER_DAY
}

function canPlay(day: string, records: Record<string, DayRecordV2 | null>): boolean {
  return dayNumber(day) >= 1 && !isDone(records[day])
}

// ---------------------------------------------------------------- the game

/** The Daily Read: a landing screen, today's five snaps, the day's grade, and the extras. */
export function DailyGame({ footer }: { footer?: ReactNode }) {
  const [today] = useState(() => dayKey())
  const yesterday = previousDay(today)
  const [records, setRecords] = useState<Record<string, DayRecordV2 | null>>(() => ({
    [today]: loadRecord(today),
    [yesterday]: loadRecord(yesterday),
  }))
  const [view, setView] = useState<View>(() =>
    isDone(records[today]) ? { kind: 'final', day: today } : { kind: 'landing' },
  )
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs)
  const [howTo, setHowTo] = useState(false)
  const [stats, setStats] = useState<Record<string, DayStats | null>>({})
  const [rng] = useState(() => createRng(Date.now() >>> 0))
  // Practice snaps played this visit, so the next one is a play and look not seen lately.
  const practiced = useRef<SnapSpec[]>([])
  const nextPractice = useCallback(() => {
    const spec = practiceSnap(rng, null, practiced.current.slice(-PRACTICE_MEMORY))
    practiced.current.push(spec)
    return spec
  }, [rng])

  const statsDay = view.kind === 'play' || view.kind === 'final' ? view.day : today
  useEffect(() => {
    let live = true
    void fetchDayStats(statsDay).then((s) => {
      if (live) setStats((current) => ({ ...current, [statsDay]: s }))
    })
    return () => {
      live = false
    }
  }, [statsDay])

  const updatePrefs = useCallback((change: Partial<Prefs>) => {
    setPrefs((current) => {
      const next = { ...current, ...change }
      savePrefs(next)
      return next
    })
  }, [])

  const openHowTo = useCallback(() => {
    setHowTo(true)
    updatePrefs({ onboarded: true })
  }, [updatePrefs])

  // "?" opens How to play from any screen.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === '?' && !howTo) openHowTo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [howTo, openHowTo])

  // The season reads every saved day on this device, so it is worked out on each render.
  const yourSeason = season(today)
  const helmet = prefs.wearing

  const finishSnap = (day: string, late: boolean, choice: SnapChoice) => {
    const choices = [...(records[day]?.choices ?? []), choice]
    const record: DayRecordV2 = { day, choices, ...(late ? { late: true } : {}) }
    const done = choices.length >= SNAPS_PER_DAY
    if (done) {
      const grades = replayDay(day, choices).map((p) => p.grade)
      record.summary = summarize(grades)
      // Only today's five, played today, count toward everyone's numbers.
      if (!late && day === today) {
        void submitDay(day, grades)
          .then(() => fetchDayStats(day))
          .then((s) => setStats((current) => ({ ...current, [day]: s })))
      }
    }
    saveRecord(record)
    setRecords((current) => ({ ...current, [day]: record }))
    if (done) setView({ kind: 'final', day })
  }

  let body: ReactNode = null
  if (view.kind === 'play') {
    const specs = dailySnaps(view.day)
    const done = records[view.day]?.choices ?? []
    const index = done.length
    const spec = specs[index]
    const played = replayDay(view.day, done)
    if (spec != null) {
      body = (
        <>
          <PlayHeader
            title={`Daily Read No. ${dayNumber(view.day)}${view.late ? ', played late' : ''}`}
            grades={played.map((p) => p.grade)}
            current={index}
          />
          <SnapRound
            key={`${view.day}:${index}`}
            spec={spec}
            index={index}
            total={SNAPS_PER_DAY}
            last={index === SNAPS_PER_DAY - 1}
            helmet={helmet}
            stats={view.late ? null : snapStats(stats[view.day] ?? null, index)}
            onDone={(choice) => finishSnap(view.day, view.late, choice)}
          />
        </>
      )
    }
  } else if (view.kind === 'guided') {
    const n = view.n
    body = (
      <>
        <PlayHeader title="Guided snaps" grades={[]} current={null} />
        <SnapRound
          key={`guided:${n}`}
          spec={guidedSpec(n)}
          index={n}
          total={GUIDED.length}
          last={n === GUIDED.length - 1}
          helmet={helmet}
          tips={GUIDED[n]?.tips}
          onDone={() => {
            if (n + 1 < GUIDED.length) setView({ kind: 'guided', n: n + 1 })
            else {
              updatePrefs({ onboarded: true })
              setView({ kind: 'landing' })
            }
          }}
        />
      </>
    )
  } else if (view.kind === 'practice') {
    const n = view.n
    body = (
      <>
        <PlayHeader title={`Practice, snap ${n + 1}`} grades={[]} current={null} />
        <SnapRound
          key={`practice:${n}`}
          spec={view.spec}
          index={n}
          total={n + 1}
          last={false}
          helmet={helmet}
          onDone={() => setView({ kind: 'practice', n: n + 1, spec: nextPractice() })}
        />
      </>
    )
  } else if (view.kind === 'final') {
    const record = records[view.day] ?? loadRecord(view.day)
    const late = record?.late === true
    body = (
      <Final
        day={view.day}
        late={late}
        played={replayDay(view.day, record?.choices ?? [])}
        stats={late ? null : (stats[view.day] ?? null)}
        canPlayYesterday={view.day === today && canPlay(yesterday, records)}
        onYesterday={() => setView({ kind: 'play', day: yesterday, late: true })}
        onPractice={() => setView({ kind: 'practice', n: 0, spec: nextPractice() })}
        onLocker={() => setView({ kind: 'locker' })}
        onHome={() =>
          setView(isDone(records[today]) ? { kind: 'final', day: today } : { kind: 'landing' })
        }
        season={yourSeason}
        helmet={helmet}
        footer={footer}
      />
    )
  } else if (view.kind === 'locker') {
    body = (
      <Locker
        bestStreak={yourSeason.bestStreak}
        wearing={prefs.wearing}
        onWear={(id) => updatePrefs({ wearing: id })}
        onBack={() =>
          setView(isDone(records[today]) ? { kind: 'final', day: today } : { kind: 'landing' })
        }
      />
    )
  } else {
    body = (
      <Landing
        day={today}
        record={records[today] ?? null}
        canPlayYesterday={canPlay(yesterday, records)}
        newHere={!prefs.onboarded}
        season={yourSeason}
        helmet={helmet}
        onPlay={() =>
          setView(
            isDone(records[today])
              ? { kind: 'final', day: today }
              : { kind: 'play', day: today, late: false },
          )
        }
        onYesterday={() => setView({ kind: 'play', day: yesterday, late: true })}
        onGuided={() => setView({ kind: 'guided', n: 0 })}
        onHowTo={openHowTo}
        onLocker={() => setView({ kind: 'locker' })}
      />
    )
  }

  return (
    <>
      {body}
      <HowToPlay open={howTo} onClose={() => setHowTo(false)} />
    </>
  )
}

// ---------------------------------------------------------------- header

function PlayHeader({
  title,
  grades,
  current,
}: {
  title: string
  grades: readonly Grade[]
  current: number | null
}) {
  const rating = grades.length > 0 ? passerRating(dayLine(grades)) : null
  return (
    <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-3 pt-3">
      <p className="min-w-0 truncate text-sm font-bold">{title}</p>
      <div className="flex shrink-0 items-center gap-3">
        {current != null && <ResultDots tones={grades.map(dotTone)} current={current} />}
        {rating != null && (
          <span className="text-sm tabular-nums">
            <span className="text-muted-foreground">Rating </span>
            <span className="font-bold">{rating.toFixed(1)}</span>
          </span>
        )}
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-xl bg-muted/50 px-2 py-2">
      <div className="font-display text-2xl font-black tabular-nums">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  )
}

// ---------------------------------------------------------------- landing

function Landing({
  day,
  record,
  canPlayYesterday,
  newHere,
  season: s,
  helmet,
  onPlay,
  onYesterday,
  onGuided,
  onHowTo,
  onLocker,
}: {
  day: string
  record: DayRecordV2 | null
  canPlayYesterday: boolean
  newHere: boolean
  season: Season
  helmet: LockerId
  onPlay: () => void
  onYesterday: () => void
  onGuided: () => void
  onHowTo: () => void
  onLocker: () => void
}) {
  const started = record?.choices.length ?? 0
  const unlock = nextUnlock(s.bestStreak)
  const wearing = LOCKER.find((item) => item.id === helmet) ?? LOCKER[0]

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== ' ' && event.key !== 'Enter') return
      const el = event.target
      if (el instanceof HTMLElement && el.closest('button, a, input, textarea, dialog[open]'))
        return
      event.preventDefault()
      onPlay()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onPlay])

  const playLabel =
    started >= SNAPS_PER_DAY
      ? "See today's grade"
      : started > 0
        ? `Back to snap ${started + 1}`
        : 'Play today'

  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-5 px-5 py-8 text-center">
      <Emblem className="size-28" />
      <div>
        <h1 className="font-display text-5xl font-black tracking-tight">Daily Read</h1>
        <p className="mt-1 text-sm font-semibold text-muted-foreground">
          No. {dayNumber(day)}, {dateSay(day)}
        </p>
      </div>
      <p className="text-balance">
        Five snaps. Check the odds, snap it, make one throw. Same five for everyone, new ones at
        midnight.
      </p>
      <div className="flex w-full flex-col gap-2">
        <PillButton size="lg" ring onClick={onPlay} keyHint="Space">
          {playLabel}
        </PillButton>
        <PillButton variant="outline" onClick={onHowTo} keyHint="?">
          How to play
        </PillButton>
        <FxToggles className="justify-center" />
        {newHere && (
          <PillButton variant="gold" onClick={onGuided}>
            New here? Take five guided snaps
          </PillButton>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        Your day becomes a passer rating.{' '}
        <span className="font-semibold text-gold">{PERFECT_RATING}</span> is a perfect day.
      </p>
      {canPlayYesterday && (
        <button
          type="button"
          onClick={onYesterday}
          className="rounded text-sm font-semibold text-gold underline-offset-4 hover:underline focus-visible:focus-ring"
        >
          Missed yesterday? Play No. {dayNumber(previousDay(day))}
        </button>
      )}
      <Card className="w-full text-left">
        <div className="flex items-center gap-3">
          <Helmet look={helmet} className="size-12" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
              Your QB
            </p>
            <p className="font-semibold">{wearing.name}</p>
          </div>
          <PillButton variant="ghost" size="sm" onClick={onLocker}>
            Locker
          </PillButton>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
          <Stat label="Streak" value={s.streak} />
          <Stat label="Best streak" value={s.bestStreak} />
          <Stat label="Days played" value={s.played} />
        </div>
        {unlock != null && (
          <div className="mt-3">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Next: {unlock.item.name}</span>
              <span>
                {unlock.toGo} {unlock.toGo === 1 ? 'day' : 'days'} to go
              </span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-gold"
                style={{
                  width: `${Math.min(100, (s.bestStreak / Math.max(1, unlock.item.days)) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- the day's grade

function useCountdown(): string {
  const [ms, setMs] = useState(() => msToMidnight())
  useEffect(() => {
    const id = window.setInterval(() => setMs(msToMidnight()), 30_000)
    return () => window.clearInterval(id)
  }, [])
  return countdownText(ms)
}

function Final({
  day,
  late,
  played,
  stats,
  canPlayYesterday,
  onYesterday,
  onPractice,
  onLocker,
  onHome,
  season: s,
  helmet,
  footer,
}: {
  day: string
  late: boolean
  played: readonly PlayedSnap[]
  stats: DayStats | null
  canPlayYesterday: boolean
  onYesterday: () => void
  onPractice: () => void
  onLocker: () => void
  onHome: () => void
  season: Season
  helmet: LockerId
  footer?: ReactNode
}) {
  const grades = played.map((p) => p.grade)
  const line = dayLine(grades)
  const sum = summarize(grades)
  const medal = medalFor(sum.rating)
  // The rating counts up when the day's card opens, with a cheer for a medal.
  const rating = useCountUp(sum.rating, 1100, 200, true)
  useEffect(() => {
    if (medal == null) return
    const id = window.setTimeout(() => play('medal'), 1300)
    return () => window.clearTimeout(id)
  }, [medal])
  const text = shareTextV2(day, grades)
  const countdown = useCountdown()
  const top = topPercent(stats, sum.points)
  const average = averagePoints(stats)
  const [shared, setShared] = useState<'idle' | 'copied' | 'failed'>('idle')

  const share = async () => {
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ text })
        return
      }
      await navigator.clipboard.writeText(text)
      setShared('copied')
    } catch (error) {
      // Closing the share sheet is not a failure.
      if (error instanceof DOMException && error.name === 'AbortError') return
      setShared('failed')
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6">
      <Card
        className={cx(
          'relative flex flex-col items-center gap-3 overflow-hidden text-center',
          medal === 'gold' && 'border-gold',
        )}
      >
        {medal === 'gold' && <Confetti count={48} />}
        <p className="text-sm font-semibold text-muted-foreground">
          Daily Read No. {dayNumber(day)}
          {late ? ', played late' : ''}
        </p>
        <Emblem medal={medal} className="dr-pop size-36">
          <span className="font-display text-4xl font-black text-background tabular-nums">
            {rating.toFixed(1)}
          </span>
        </Emblem>
        <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
          Passer rating
        </p>
        <h1 className="font-display text-4xl font-black tracking-tight">{rankFor(sum.rating)}</h1>
        <ResultDots tones={grades.map(dotTone)} size="lg" />
        <p className="text-balance">{oneLiner(medal, sum.rating)}</p>
        <div className="grid w-full grid-cols-3 gap-2 sm:grid-cols-6">
          <Stat label="Comp" value={`${line.comp}/${line.att}`} />
          <Stat label="Yards" value={line.yds} />
          <Stat label="TD" value={line.td} />
          <Stat label="INT" value={line.int} />
          <Stat label="Right reads" value={`${sum.reads}/${grades.length}`} />
          <Stat label="Points" value={sum.points} />
        </div>
      </Card>

      {top != null && average != null && stats != null && (
        <Card className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
              You vs everyone today
            </p>
            <p className="mt-1 font-display text-3xl font-black">Top {top}%</p>
          </div>
          <div className="text-right text-sm">
            <p>
              Your points <span className="font-bold tabular-nums">{sum.points}</span>
            </p>
            <p className="text-muted-foreground">
              Average <span className="tabular-nums">{average}</span> across {stats.players} players
            </p>
          </div>
        </Card>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-bold">Your five</h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {played.map((p, i) => (
            <SnapCard key={i} n={i} played={p} helmet={helmet} />
          ))}
        </div>
      </section>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-semibold">Share your day</p>
            <p className="text-sm text-muted-foreground">Next five in {countdown}.</p>
          </div>
          <PillButton ring onClick={() => void share()}>
            Share
          </PillButton>
        </div>
        <pre className="rounded-xl bg-muted/50 p-3 text-left font-sans text-sm whitespace-pre-wrap">
          {text}
        </pre>
        {shared === 'copied' && (
          <p className="text-sm text-muted-foreground">Copied. Paste it anywhere.</p>
        )}
        {shared === 'failed' && (
          <p className="text-sm text-muted-foreground">Copy the text above to share it.</p>
        )}
      </Card>

      <div className="grid gap-2 sm:grid-cols-3">
        {canPlayYesterday && (
          <PillButton variant="gold" onClick={onYesterday}>
            Play yesterday&apos;s five
          </PillButton>
        )}
        <PillButton variant="outline" onClick={onPractice}>
          Keep practicing
        </PillButton>
        <PillButton variant="outline" onClick={onLocker}>
          Locker
        </PillButton>
        {late && (
          <PillButton variant="ghost" onClick={onHome}>
            Back to today
          </PillButton>
        )}
      </div>

      <Card>
        <h2 className="text-sm font-bold">Your season</h2>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center text-sm sm:grid-cols-5">
          <Stat label="Days played" value={s.played} />
          <Stat label="Streak" value={s.streak} />
          <Stat label="Best streak" value={s.bestStreak} />
          <Stat label="Best rating" value={s.bestRating.toFixed(1)} />
          <Stat label="Perfect snaps" value={s.perfects} />
        </div>
        {late && (
          <p className="mt-2 text-xs text-muted-foreground">
            Days played late don&apos;t count toward a streak.
          </p>
        )}
      </Card>

      {footer}
    </div>
  )
}

function SnapCard({ n, played, helmet }: { n: number; played: PlayedSnap; helmet: LockerId }) {
  const { spec, choice, grade } = played
  const snap = useMemo(() => snapFor(spec, choice), [spec, choice])
  const release = grade.at ?? snap.pressureT
  const best =
    grade.best != null ? catchSpot(snap, grade.best.target, grade.best.type, grade.best.at) : null
  const flight = grade.outcome.flight
  const arcs = [
    ...(best != null ? [{ from: best.from, to: best.to, tone: 'read' as const }] : []),
    ...(flight != null && grade.best?.target !== flight.target
      ? [{ from: flight.from, to: flight.to, tone: 'you' as const }]
      : []),
  ]
  return (
    <Card className="flex flex-col gap-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-bold">Snap {n + 1}</span>
        <ResultDots tones={[dotTone(grade)]} total={1} size="sm" />
      </div>
      <div className="overflow-hidden rounded-xl bg-turf">
        <Field
          snap={snap}
          t={release}
          helmet={helmet}
          arcs={arcs}
          className="max-h-40"
          label={`Snap ${n + 1}: ${VERDICT_SAY[grade.verdict]}`}
        />
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold">{VERDICT_SAY[grade.verdict]}</span>
        <span className="font-display text-xl font-black tabular-nums">
          {grade.total > 0 ? `+${grade.total}` : grade.total}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {COVERAGE_NAME[grade.coverage]}. {grade.total >= PERFECT ? grade.youSay : grade.bestSay}
      </p>
    </Card>
  )
}

// ---------------------------------------------------------------- locker

function Locker({
  bestStreak,
  wearing,
  onWear,
  onBack,
}: {
  bestStreak: number
  wearing: LockerId
  onWear: (id: LockerId) => void
  onBack: () => void
}) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-4xl font-black tracking-tight">Locker</h1>
          <p className="text-sm text-muted-foreground">
            Finish days in a row to unlock looks for your quarterback. Best streak: {bestStreak}.
          </p>
        </div>
        <PillButton variant="outline" size="sm" onClick={onBack}>
          Back
        </PillButton>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {LOCKER.map((item) => {
          const open = bestStreak >= item.days
          const on = wearing === item.id
          return (
            <button
              key={item.id}
              type="button"
              disabled={!open}
              aria-pressed={on}
              onClick={() => onWear(item.id)}
              className={cx(
                'flex items-center gap-3 rounded-2xl border bg-card p-3 text-left focus-visible:focus-ring disabled:opacity-50',
                on ? 'border-gold' : open && 'hover:bg-accent',
              )}
            >
              <Helmet look={open ? item.id : 'rookie'} className="size-12 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{item.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {open ? item.say : `Unlocks at a ${item.days} day streak.`}
                </span>
              </span>
              {on ? (
                <Chip tone="gold">Wearing</Chip>
              ) : (
                <Chip>{open ? 'Wear' : `${item.days} days`}</Chip>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- how to play

const BUCKET_SAY: Record<(typeof BUCKETS)[number]['id'], string> = {
  read: 'Throw to the man the coverage gives you.',
  timing: 'Let it go as he comes open.',
  first: 'Move the chains, or score.',
}

function HowToPlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog == null) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose()
      }}
      className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-2xl border bg-background p-0 text-foreground backdrop:bg-background/70"
    >
      <div className="flex max-h-[85dvh] flex-col gap-4 overflow-y-auto p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-display text-3xl font-black tracking-tight">How to play</h2>
          <PillButton variant="ghost" size="sm" onClick={onClose} keyHint="Esc">
            Close
          </PillButton>
        </div>
        <ol className="flex flex-col gap-2 text-sm">
          <HowStep n={1} title="Read the situation">
            Down and distance, and the odds on each coverage from what the defense shows. Nothing to
            set and nothing to call.
          </HowStep>
          <HowStep n={2} title="Snap it">
            Tap Snap under your quarterback, or press <KeyCap>Space</KeyCap>. The ring around him
            shrinks as the rush comes. When it closes, you&apos;re sacked.
          </HowStep>
          <HowStep n={3} title="Make one decision">
            Receivers come open as they reach the ring at their break. Tap one, or press{' '}
            <KeyCap>1</KeyCap> to <KeyCap>4</KeyCap>, and the ball is out, bullet or touch,
            whichever he needs. Nothing there? <KeyCap>C</KeyCap> checks it down to the back and{' '}
            <KeyCap>A</KeyCap> throws it away. One tap per snap, no take backs.
          </HowStep>
        </ol>
        <div>
          <h3 className="text-sm font-bold">200 points a snap</h3>
          <ul className="mt-2 flex flex-col gap-1.5 text-sm">
            {BUCKETS.map((b) => (
              <li key={b.id} className="flex items-center gap-2">
                <span className={cx('size-3 shrink-0 rounded-full', b.tone)} />
                <span className="w-20 shrink-0 font-semibold">{b.label}</span>
                <span className="w-8 shrink-0 text-right tabular-nums">{b.max}</span>
                <span className="text-muted-foreground">{BUCKET_SAY[b.id]}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-muted-foreground">
            A pick is {PICK_POINTS} and nothing else counts. A checkdown tops out at {CHECKDOWN_CAP}
            .
          </p>
        </div>
        <div>
          <h3 className="text-sm font-bold">Your day</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Your five throws become an NFL passer rating, from 0 to {PERFECT_RATING}. Gold at 118,
            silver at 90, bronze at 60. Finish days in a row to unlock looks in the locker.
          </p>
        </div>
        <p className="text-sm text-muted-foreground">
          After each snap, open the teach tape (<KeyCap>R</KeyCap>): what the defense showed, what
          it really was, who to read, and the throw that scores 200.
        </p>
      </div>
    </dialog>
  )
}

function HowStep({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3 rounded-xl border bg-card p-3">
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary font-bold text-primary-foreground">
        {n}
      </span>
      <span>
        <span className="block font-semibold">{title}</span>
        <span className="text-muted-foreground">{children}</span>
      </span>
    </li>
  )
}
