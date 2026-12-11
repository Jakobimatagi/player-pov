import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cx } from './cx'
import type { DotTone } from './grade'

/**
 * The Daily Read's base components. Every colour is a theme token from src/index.css, so
 * the page follows the app's dark and light themes.
 */

/** A key on the keyboard, drawn small inside buttons and in the keys card. */
export function KeyCap({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cx(
        'inline-flex h-5 min-w-5 items-center justify-center rounded border border-current/30 px-1 font-sans text-[0.68rem] leading-none font-semibold opacity-80',
        className,
      )}
    >
      {children}
    </kbd>
  )
}

type PillVariant = 'primary' | 'outline' | 'gold' | 'ghost' | 'danger'

const PILL: Record<PillVariant, string> = {
  primary: 'bg-primary text-primary-foreground hover:bg-primary/85',
  outline: 'border border-border bg-card hover:bg-accent',
  gold: 'border-2 border-gold text-gold hover:bg-gold/10',
  ghost: 'hover:bg-accent',
  danger: 'border border-destructive/60 text-destructive hover:bg-destructive/10',
}

export function PillButton({
  variant = 'primary',
  size = 'md',
  keyHint,
  ring = false,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: PillVariant
  size?: 'sm' | 'md' | 'lg'
  keyHint?: string
  /** A gold ring around the button, for the one thing to press. */
  ring?: boolean
}) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-full font-bold tracking-tight transition-colors focus-visible:focus-ring disabled:pointer-events-none disabled:opacity-45',
        size === 'sm' ? 'h-9 px-4 text-sm' : size === 'lg' ? 'h-14 px-8 text-lg' : 'h-12 px-6',
        PILL[variant],
        ring && 'ring-2 ring-gold ring-offset-2 ring-offset-background',
        className,
      )}
    >
      {children}
      {/* Key hints are for keyboards, so a phone doesn't show them. */}
      {keyHint != null && <KeyCap className="pointer-coarse:hidden">{keyHint}</KeyCap>}
    </button>
  )
}

type ChipTone = 'neutral' | 'gold' | 'good' | 'bad' | 'live' | 'info' | 'warn'

const CHIP: Record<ChipTone, string> = {
  neutral: 'border-border bg-card/90 text-foreground',
  gold: 'border-gold/70 bg-card/90 text-gold',
  good: 'border-success/50 bg-success-subtle text-success',
  bad: 'border-destructive/50 bg-danger-subtle text-destructive',
  live: 'border-primary/60 bg-primary text-primary-foreground',
  info: 'border-info/50 bg-info-subtle text-info',
  warn: 'border-warning/50 bg-warning-subtle text-warning',
}

export function Chip({
  tone = 'neutral',
  wrap = false,
  className,
  children,
}: {
  tone?: ChipTone
  /** Let long words break onto a second line, on a narrow screen. */
  wrap?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold backdrop-blur-sm',
        wrap ? 'max-w-full text-balance' : 'whitespace-nowrap',
        CHIP[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

export function Card({
  className,
  children,
  as: As = 'section',
}: {
  className?: string
  children: ReactNode
  as?: 'section' | 'div' | 'article'
}) {
  return <As className={cx('rounded-2xl border bg-card p-4', className)}>{children}</As>
}

export interface Segment {
  label: string
  value: number
  /** A bg-* token class. */
  tone: string
  /** Shown in the segment when there is room. */
  note?: string
}

/** A bar split into labelled parts sized by value. */
export function SegmentedBar({
  segments,
  showLabels = true,
  className,
}: {
  segments: readonly Segment[]
  showLabels?: boolean
  className?: string
}) {
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0) || 1
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full">
        {segments.map((s) => (
          <div
            key={s.label}
            className={s.tone}
            style={{ width: `${(Math.max(0, s.value) / total) * 100}%` }}
            title={`${s.label} ${s.note ?? s.value}`}
          />
        ))}
      </div>
      {showLabels && (
        <div className="flex w-full gap-0.5 text-[0.7rem] leading-tight">
          {segments.map((s) => (
            <div
              key={s.label}
              className="min-w-0"
              style={{ width: `${(Math.max(0, s.value) / total) * 100}%` }}
            >
              <div className="truncate font-semibold">{s.label}</div>
              <div className="truncate text-muted-foreground tabular-nums">{s.note ?? s.value}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** One bucket of the score: a bar, the points out of the max, and why. */
export function ScoreRow({
  label,
  points,
  max,
  tone,
  why,
  muted = false,
}: {
  label: string
  points: number
  max: number
  /** A bg-* token class for the bar. */
  tone: string
  why: string
  /** Shown struck through when a pick wipes the snap. */
  muted?: boolean
}) {
  const share = max > 0 ? Math.max(0, Math.min(1, points / max)) : 0
  return (
    <div
      className={cx(
        'grid grid-cols-[5.5rem_1fr_3.5rem] items-center gap-x-3 gap-y-0.5',
        muted && 'opacity-45',
      )}
    >
      <span className="text-sm font-semibold">{label}</span>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={cx('h-full rounded-full', tone)} style={{ width: `${share * 100}%` }} />
      </div>
      <span className={cx('text-right text-sm font-bold tabular-nums', muted && 'line-through')}>
        {points}
        <span className="font-normal text-muted-foreground">/{max}</span>
      </span>
      <span className="col-span-2 col-start-2 text-xs text-muted-foreground">{why}</span>
    </div>
  )
}

/** A disclosure built on details and summary, so it works with the keyboard for free. */
export function Accordion({
  title,
  children,
  open,
  className,
}: {
  title: ReactNode
  children: ReactNode
  open?: boolean
  className?: string
}) {
  return (
    <details open={open} className={cx('group rounded-xl border bg-card', className)}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm font-semibold focus-visible:focus-ring [&::-webkit-details-marker]:hidden">
        <span>{title}</span>
        <span
          aria-hidden
          className="text-muted-foreground transition-transform group-open:rotate-90"
        >
          ›
        </span>
      </summary>
      <div className="px-4 pb-4 text-sm">{children}</div>
    </details>
  )
}

const DOT_CLASS: Record<DotTone, string> = {
  perfect: 'bg-gold border-gold',
  first: 'bg-success border-success',
  complete: 'bg-info border-info',
  miss: 'bg-muted-foreground/40 border-muted-foreground/40',
  pick: 'bg-destructive border-destructive',
  sack: 'bg-foreground border-foreground',
}

const DOT_SAY: Record<DotTone, string> = {
  perfect: 'perfect snap',
  first: 'first down',
  complete: 'complete, short of the sticks',
  miss: 'incomplete',
  pick: 'picked off',
  sack: 'sacked',
}

/** One dot per snap: filled with the result, hollow for snaps not played yet. */
export function ResultDots({
  tones,
  total = 5,
  current,
  size = 'md',
}: {
  tones: readonly DotTone[]
  total?: number
  current?: number
  size?: 'sm' | 'md' | 'lg'
}) {
  const dim = size === 'sm' ? 'size-2.5' : size === 'lg' ? 'size-4' : 'size-3'
  const label = tones.length === 0 ? 'No snaps played yet' : tones.map((t) => DOT_SAY[t]).join(', ')
  return (
    <span className="inline-flex items-center gap-1.5" role="img" aria-label={label}>
      {Array.from({ length: total }, (_, i) => {
        const tone = tones[i]
        return (
          <span
            key={i}
            className={cx(
              'rounded-full border-2',
              dim,
              tone != null ? DOT_CLASS[tone] : 'border-muted-foreground/50',
              i === current && tone == null && 'border-primary',
            )}
          />
        )
      })}
    </span>
  )
}

/** A small helmet, drawn in the colours of the locker item. */
export function Helmet({ look = 'rookie', className }: { look?: string; className?: string }) {
  const shell =
    look === 'pylon'
      ? 'fill-primary'
      : look === 'navy'
        ? 'fill-background'
        : look === 'gold' || look === 'hundred'
          ? 'fill-gold'
          : look === 'film'
            ? 'fill-chalk'
            : 'fill-muted-foreground'
  const stripe =
    look === 'chalk'
      ? 'stroke-chalk'
      : look === 'navy'
        ? 'stroke-gold'
        : look === 'film'
          ? 'stroke-primary'
          : null
  return (
    <svg viewBox="0 0 32 28" className={cx('size-8', className)} aria-hidden>
      {look === 'hundred' && (
        <circle cx={15} cy={14} r={13.5} className="fill-none stroke-gold" strokeWidth={1.2} />
      )}
      <path
        d="M4 17c0-7 5-12 12-12s12 5 12 11v3h-9l-2 4H8c-2.5 0-4-2-4-6Z"
        className={cx(shell, 'stroke-foreground/60')}
        strokeWidth={1}
      />
      {stripe != null && (
        <path d="M15 5.2c0 3 .3 7 1 11" className={cx(stripe, 'fill-none')} strokeWidth={2.2} />
      )}
      <path
        d="M19 19h10M19 22h8M24 19v3"
        className="fill-none stroke-foreground/70"
        strokeWidth={1.4}
      />
      <circle
        cx={11}
        cy={15}
        r={2}
        className="fill-background stroke-foreground/50"
        strokeWidth={0.8}
      />
    </svg>
  )
}

/** The Daily Read's own mark: a shield with a football across it. */
export function Emblem({
  medal,
  children,
  className,
}: {
  medal?: 'gold' | 'silver' | 'bronze' | null
  children?: ReactNode
  className?: string
}) {
  const fill =
    medal === 'gold'
      ? 'fill-gold'
      : medal === 'silver'
        ? 'fill-medal-silver'
        : medal === 'bronze'
          ? 'fill-medal-bronze'
          : 'fill-primary'
  return (
    <div className={cx('relative inline-grid place-items-center', className)}>
      <svg viewBox="0 0 100 112" className="size-full drop-shadow-lg" aria-hidden>
        <path d="M50 3 93 17v38c0 27-18 45-43 54C25 100 7 82 7 55V17Z" className={fill} />
        <path
          d="M50 11 85 22v33c0 22-14 37-35 45C29 92 15 77 15 55V22Z"
          className="fill-none stroke-background/45"
          strokeWidth={2}
        />
        {children == null && (
          <g transform="rotate(-30 50 56)">
            <ellipse cx={50} cy={56} rx={26} ry={14} className="fill-background" />
            <path
              d="M36 56h28M44 52v8M50 52v8M56 52v8"
              className="fill-none stroke-chalk"
              strokeWidth={2.2}
            />
          </g>
        )}
      </svg>
      {children != null && (
        <div className="absolute inset-0 grid place-items-center pb-[12%]">{children}</div>
      )}
    </div>
  )
}
