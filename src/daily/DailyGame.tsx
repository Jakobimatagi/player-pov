import { useState } from 'react'
import { createRng, dailySnaps, dayKey, dayNumber, practiceSnap, SNAPS_PER_DAY } from './daily'
import type { SnapSpec } from './engine'
import {
  dayTotal,
  loadDay,
  saveDay,
  shareText,
  SNAP_MAX,
  square,
  streak,
  type SnapResult,
} from './score'
import { SnapRound } from './SnapRound'

/** Today's five snaps, then the score screen, then practice snaps for as long as they like. */
export function DailyGame({ footer }: { footer?: React.ReactNode }) {
  const [today] = useState(() => dayKey())
  const [specs] = useState(() => dailySnaps(today))
  const [results, setResults] = useState<SnapResult[]>(() => loadDay(today)?.results ?? [])
  const [practice, setPractice] = useState<{ n: number; spec: SnapSpec } | null>(null)
  const [rng] = useState(() => createRng(Date.now() >>> 0))

  if (practice != null) {
    return (
      <SnapRound
        key={`p${practice.n}`}
        spec={practice.spec}
        label={`Practice snap ${practice.n + 1}`}
        last={false}
        onDone={() => setPractice({ n: practice.n + 1, spec: practiceSnap(rng) })}
      />
    )
  }

  const index = results.length
  const spec = specs[index]
  if (index < SNAPS_PER_DAY && spec != null) {
    return (
      <SnapRound
        key={index}
        spec={spec}
        label={`Daily Read #${dayNumber(today)}, snap ${index + 1} of ${SNAPS_PER_DAY}`}
        last={index === SNAPS_PER_DAY - 1}
        onDone={(result) => {
          const next = [...results, result]
          saveDay({ day: today, results: next })
          setResults(next)
        }}
      />
    )
  }

  return (
    <Summary
      day={today}
      results={results}
      onPractice={() => setPractice({ n: 0, spec: practiceSnap(rng) })}
      footer={footer}
    />
  )
}

function Summary({
  day,
  results,
  onPractice,
  footer,
}: {
  day: string
  results: SnapResult[]
  onPractice: () => void
  footer?: React.ReactNode
}) {
  const text = shareText(day, results)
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
        {dayTotal(results)}
        <span className="text-2xl text-muted-foreground">/{SNAPS_PER_DAY * SNAP_MAX}</span>
      </p>
      <p className="text-3xl tracking-widest" aria-hidden>
        {results.map(square).join('')}
      </p>
      <ul className="w-full divide-y rounded-xl border bg-card text-left text-sm">
        {results.map((r, i) => (
          <li key={i} className="flex justify-between gap-3 px-4 py-2">
            <span>Snap {i + 1}</span>
            <span className="text-muted-foreground">
              {r.result === 'complete'
                ? `${r.yards} yards`
                : r.result === 'away'
                  ? 'thrown away'
                  : r.result === 'pick'
                    ? 'picked'
                    : r.result === 'sack'
                      ? 'sacked'
                      : 'incomplete'}
              {r.read ? ', right read' : ''}
            </span>
            <span className="font-semibold tabular-nums">{r.total}</span>
          </li>
        ))}
      </ul>
      {days > 1 && <p className="text-sm">{days} days in a row.</p>}
      <div className="grid w-full grid-cols-2 gap-2">
        <button
          type="button"
          className="h-12 rounded-lg bg-primary font-semibold text-primary-foreground hover:bg-primary/85 focus-visible:focus-ring"
          onClick={() => void share()}
        >
          Share my score
        </button>
        <button
          type="button"
          className="h-12 rounded-lg border bg-card font-semibold hover:bg-accent focus-visible:focus-ring"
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
