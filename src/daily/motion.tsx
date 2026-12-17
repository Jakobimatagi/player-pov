import { type CSSProperties, useMemo } from 'react'
import { cx } from './cx'
import { play, setFx, useFx } from './fx'
import { useCountUp } from './countUp'
import { LEVELS } from './scan'
import type { StampTone } from './stamp'

/**
 * The moments that make a snap feel like a game: the cadence before the ball moves, the
 * stamp when the play is decided, confetti for the big ones, and numbers that count up.
 * Styles live in src/index.css (the dr-* classes) and switch off for reduced motion.
 */

const STAMP: Record<StampTone, string> = {
  gold: 'bg-gold text-background',
  good: 'bg-success text-background',
  bad: 'bg-destructive text-background',
  neutral: 'bg-background/95 text-foreground',
}

export function ResultStamp({
  text,
  tone,
  big,
  points,
}: {
  text: string
  tone: StampTone
  big: boolean
  points: number | null
}) {
  const shown = useCountUp(points ?? 0, 650, 260)
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2">
      <span
        className={cx(
          'dr-stamp rounded-xl px-5 py-2 font-display font-black tracking-tight uppercase shadow-2xl ring-4 ring-background/40',
          big ? 'text-4xl sm:text-6xl' : 'text-3xl sm:text-4xl',
          STAMP[tone],
        )}
      >
        {text}
      </span>
      {points != null && (
        <span
          className={cx(
            'dr-pop rounded-full px-4 py-1 font-display text-2xl font-black tabular-nums shadow-lg [animation-delay:200ms]',
            points >= 200 ? 'bg-gold text-background' : 'bg-background/90 text-foreground',
          )}
        >
          {points > 0 ? `+${shown}` : points}
        </span>
      )}
    </div>
  )
}

/** "Set", then "Hut": a beat of anticipation before the ball moves. */
export function Cadence({ word }: { word: 'Set' | 'Hut' | null }) {
  if (word == null) return null
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <span
        key={word}
        className={cx(
          'dr-cadence font-display font-black tracking-tight uppercase drop-shadow-lg',
          word === 'Hut' ? 'text-7xl text-gold' : 'text-5xl text-chalk',
        )}
      >
        {word === 'Hut' ? 'Hut!' : 'Set'}
      </span>
    </div>
  )
}

const CONFETTI_TONES = ['bg-gold', 'bg-primary', 'bg-chalk', 'bg-success', 'bg-info'] as const

/** A burst of confetti from the middle of its box. Deterministic, so it looks the same each time. */
export function Confetti({ count = 36, className }: { count?: number; className?: string }) {
  const bits = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const a = (i / count) * Math.PI * 2 + (i % 3) * 0.4
        const speed = 7 + ((i * 37) % 9)
        return {
          tone: CONFETTI_TONES[i % CONFETTI_TONES.length],
          style: {
            '--dx': `${Math.cos(a) * speed}rem`,
            '--up': `${-6 - ((i * 13) % 7)}rem`,
            '--fall': `${4 + ((i * 7) % 8)}rem`,
            '--rot': `${(i % 2 === 0 ? 1 : -1) * (360 + ((i * 53) % 540))}deg`,
            '--delay': `${(i % 6) * 25}ms`,
            '--dur': `${1100 + ((i * 29) % 600)}ms`,
          } as CSSProperties,
        }
      }),
    [count],
  )
  return (
    <div
      aria-hidden
      className={cx('pointer-events-none absolute inset-0 overflow-hidden', className)}
    >
      {bits.map((b, i) => (
        <span key={i} className={cx('dr-confetti', b.tone)} style={b.style} />
      ))}
    </div>
  )
}

const TOGGLE =
  'h-8 rounded-full border px-3 text-xs font-semibold focus-visible:focus-ring aria-pressed:border-gold aria-pressed:text-gold'

/** The view, the linemen and the sound: small enough to sit in the game's header. */
export function FxToggles({ className }: { className?: string }) {
  const fx = useFx()
  return (
    <div className={cx('flex flex-wrap items-center gap-1', className)}>
      <div role="group" aria-label="View" className="flex rounded-full border bg-card p-0.5">
        {(
          [
            ['board', '2D board'],
            ['pocket', 'In the pocket'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={fx.view === id}
            onClick={() => {
              setFx({ view: id })
              play('tap')
            }}
            className={cx(
              'h-7 rounded-full px-3 text-xs font-semibold focus-visible:focus-ring',
              fx.view === id ? 'bg-primary text-primary-foreground' : 'hover:bg-accent',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {fx.view === 'pocket' && (
        <div role="group" aria-label="Level" className="flex rounded-full border bg-card p-0.5">
          {LEVELS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={fx.level === id}
              onClick={() => {
                setFx({ level: id })
                play('tap')
              }}
              className={cx(
                'h-7 rounded-full px-3 text-xs font-semibold focus-visible:focus-ring',
                fx.level === id ? 'bg-primary text-primary-foreground' : 'hover:bg-accent',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        aria-pressed={fx.linemen}
        onClick={() => setFx({ linemen: !fx.linemen })}
        className={cx(TOGGLE, 'bg-card hover:bg-accent')}
      >
        {fx.linemen ? 'Linemen on' : 'Linemen off'}
      </button>
      <button
        type="button"
        aria-pressed={fx.sound}
        onClick={() => {
          setFx({ sound: !fx.sound })
          if (!fx.sound) play('tap')
        }}
        className={cx(TOGGLE, 'bg-card hover:bg-accent')}
      >
        {fx.sound ? 'Sound on' : 'Sound off'}
      </button>
    </div>
  )
}
