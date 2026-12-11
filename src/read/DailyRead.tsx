import { useMemo, useState } from 'react'
import { createRng, hashSeed } from './rng'
import {
  dailySnaps,
  dayKey,
  dayNumber,
  practiceSnap,
  SNAPS_PER_DAY,
  specFor,
  type DailySnap,
} from './daily'
import { ReadGame, type Round } from './ReadGame'
import { dayTotal, loadDay, saveDay, shareText, square, streak } from './results'
import { SNAP_MAX, type SnapScore } from './score'
import { COVERAGE_INFO, COVERAGES, type Coverage } from './coverages'

function roundFor(id: string, snap: DailySnap): Round {
  return { id, spec: specFor(snap) }
}

/**
 * The daily game: the same five snaps for everyone today, then a score to share and
 * practice snaps for as long as they want.
 */
export function DailyRead({ footer }: { footer?: React.ReactNode }) {
  const today = useMemo(() => dayKey(), [])
  const snaps = useMemo(() => dailySnaps(today), [today])
  const [scores, setScores] = useState<SnapScore[]>(() => loadDay(today)?.scores ?? [])
  const [practice, setPractice] = useState<{ only: Coverage | null; n: number } | null>(null)

  const finished = scores.length >= SNAPS_PER_DAY

  if (practice != null) {
    return (
      <Practice
        only={practice.only}
        n={practice.n}
        onNext={() => setPractice({ ...practice, n: practice.n + 1 })}
        onPick={(only) => setPractice({ only, n: 0 })}
        onExit={() => setPractice(null)}
      />
    )
  }

  if (!finished) {
    const index = scores.length
    const snap = snaps[index]
    if (snap == null) return null
    return (
      <ReadGame
        key={`${today}-${index}`}
        round={roundFor(`daily-${today}-${index}`, snap)}
        roundLabel={`Daily Read #${dayNumber(today)}, snap ${index + 1} of ${SNAPS_PER_DAY}`}
        doneLabel={index + 1 < SNAPS_PER_DAY ? 'Next snap' : 'See my score'}
        onDone={(record) => {
          const next = [...scores, record.score]
          saveDay({ day: today, scores: next })
          setScores(next)
        }}
      />
    )
  }

  return (
    <Summary
      day={today}
      scores={scores}
      onPractice={() => setPractice({ only: null, n: 0 })}
      footer={footer}
    />
  )
}

function Summary({
  day,
  scores,
  onPractice,
  footer,
}: {
  day: string
  scores: SnapScore[]
  onPractice: () => void
  footer?: React.ReactNode
}) {
  const total = dayTotal(scores)
  const text = shareText(day, scores)
  const days = streak(day)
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
    <div className="mx-auto flex min-h-full max-w-md flex-col items-center gap-5 px-5 py-10 text-center">
      <p className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">
        Daily Read #{dayNumber(day)}
      </p>
      <p className="font-display text-6xl font-bold tabular-nums">
        {total}
        <span className="text-2xl text-muted-foreground">/{SNAPS_PER_DAY * SNAP_MAX}</span>
      </p>
      <p className="text-3xl tracking-widest" aria-hidden>
        {scores.map(square).join('')}
      </p>
      <ul className="w-full divide-y rounded-xl border bg-card text-left text-sm">
        {scores.map((score, i) => (
          <li key={i} className="flex justify-between px-4 py-2">
            <span>Snap {i + 1}</span>
            <span className="text-muted-foreground">
              {score.read > 0 ? 'Right read' : 'Missed read'},{' '}
              {score.call > 0 ? 'called it' : 'missed call'}
            </span>
            <span className="font-semibold tabular-nums">{score.total}</span>
          </li>
        ))}
      </ul>
      {days > 1 && <p className="text-sm">{days} days in a row.</p>}
      <div className="grid w-full grid-cols-2 gap-2">
        <button
          type="button"
          className="h-12 rounded-lg bg-primary font-semibold text-primary-foreground hover:bg-primary/85"
          onClick={() => void share()}
        >
          Share my score
        </button>
        <button
          type="button"
          className="h-12 rounded-lg border bg-card font-semibold hover:bg-accent"
          onClick={onPractice}
        >
          Keep practicing
        </button>
      </div>
      {shared === 'copied' && (
        <p className="text-sm text-muted-foreground">Copied. Paste it anywhere.</p>
      )}
      {shared === 'failed' && (
        <pre className="w-full rounded-lg border bg-card p-3 text-left text-xs whitespace-pre-wrap">
          {text}
        </pre>
      )}
      <p className="text-sm text-muted-foreground">New snaps tomorrow.</p>
      {footer}
    </div>
  )
}

function Practice({
  only,
  n,
  onNext,
  onPick,
  onExit,
}: {
  only: Coverage | null
  n: number
  onNext: () => void
  onPick: (only: Coverage | null) => void
  onExit: () => void
}) {
  // A fresh run of snaps each visit; within a visit, the n-th snap stays put across renders.
  const [seed] = useState(() => Math.floor(Math.random() * 1e9))
  const round = useMemo(() => {
    const rng = createRng(hashSeed(`practice:${seed}:${n}:${only ?? 'any'}`))
    return roundFor(`practice-${seed}-${n}-${only ?? 'any'}`, practiceSnap(rng, only))
  }, [n, only, seed])
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b bg-background px-3 py-2 text-sm">
        <button type="button" className="rounded-md px-2 py-1 hover:bg-accent" onClick={onExit}>
          Back to my score
        </button>
        <span className="text-muted-foreground">Practice:</span>
        {[null, ...COVERAGES].map((coverage) => (
          <button
            key={coverage ?? 'any'}
            type="button"
            aria-pressed={only === coverage}
            className="rounded-md border px-2 py-1 aria-pressed:border-primary aria-pressed:bg-primary/15"
            onClick={() => onPick(coverage)}
          >
            {coverage == null ? 'Any' : COVERAGE_INFO[coverage].name}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        <ReadGame key={round.id} round={round} roundLabel="Practice" onDone={onNext} />
      </div>
    </div>
  )
}
