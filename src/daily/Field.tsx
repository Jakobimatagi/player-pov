import { type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import { BRAND } from '../lib/brand'
import { toGoalOf } from './daily'
import { defenderAt, endLineOf, linemenAt, offenseAt, qbAt, type Snap } from './engine'
import { CENTER, FIELD_W, type Pt } from './field'
import type { Runner } from './plays'
import { FIELD_BOTTOM, pillLayout, snapFace } from './pills'
import { LANDMARKS } from './rules'
import { cx } from './cx'
import { shownWithoutLine } from './linemen'

/**
 * The field from above, in yards: x across from the offense's left sideline, d downfield
 * from the line of scrimmage. It draws one moment of a snap plus whatever teaching marks the
 * screen asks for: routes, break rings, the rush clock, zones, throws and separation.
 */

const TOP = 34
// Room under the quarterback for the snap button and the route names.
const BOTTOM = FIELD_BOTTOM
const sy = (d: number) => TOP - d

export interface Arc {
  from: Pt
  to: Pt
  tone: 'read' | 'you'
  label?: string
}

export interface Callout {
  at: Pt
  text: string
  tone: 'good' | 'bad' | 'neutral'
}

export interface FieldProps {
  snap: Snap
  t: number
  /** The dashed routes, before the snap or when teaching. */
  showRoutes?: boolean
  /** Read number, route and depth on a label next to each player, behind the line. */
  pills?: boolean
  /** Throw number badges beside each receiver. */
  numbers?: boolean
  /** Tap a receiver. Only receivers you can throw to answer. */
  onTarget?: (i: number) => void
  /** The receiver picked while the play is paused. */
  selected?: number | null
  /** 1 at the snap down to 0 when the rush gets home; null hides the ring. */
  pressure?: number | null
  /** A ring at each receiver's break that lights up when he gets there. */
  breakRings?: boolean
  ball?: { at: Pt; h: number } | null
  zones?: boolean
  manLines?: boolean
  /** Ring the deep defenders: the hint and the first step of the teach tape. */
  deepRings?: boolean
  arcs?: readonly Arc[]
  /** Rings around each receiver coloured by how open he is. */
  separation?: (i: number) => number | null
  callouts?: readonly Callout[]
  /** Where defenders are, when they have broken on a thrown ball. */
  defenderPos?: (k: number) => Pt
  /** Where offensive players are, when one is running after the catch. */
  offensePos?: (i: number) => Pt
  /** The quarterback is on the turf after a sack. */
  qbDown?: boolean
  /** Before the snap: a Snap button on the field under the quarterback. */
  onSnap?: () => void
  /** The quarterback's look, from the locker. */
  helmet?: string
  /** Where the ball just was, newest first: a fading streak behind a thrown ball. */
  trail?: readonly { at: Pt; h: number }[]
  /** Draw both lines. Off hides the offensive line and any lineman who isn't coming free. */
  linemen?: boolean
  /** A burst where the play was decided, `age` seconds ago. */
  burst?: { at: Pt; tone: 'good' | 'bad' | 'gold'; age: number } | null
  /** Mark these receivers, as in the teach tape. */
  highlight?: readonly number[]
  className?: string
  label?: string
}

/** When a receiver reaches his break, in seconds after the snap. */
function breakTime(runner: Runner): number | null {
  if (runner.points.length < 2) return null
  const first = runner.points[0] as Pt
  return 0.12 + Math.hypot(first.x - runner.start.x, first.d - runner.start.d) / runner.speed
}

function zoneName(at: Pt): string {
  let best = ''
  let gap = Infinity
  for (const mark of Object.values(LANDMARKS)) {
    for (const side of [1, -1]) {
      const x = CENTER + mark.dx * side
      const g = Math.hypot(x - at.x, mark.d - at.d)
      if (g < gap) {
        gap = g
        best = mark.say
      }
    }
  }
  return gap < 4 ? best : 'zone'
}

const SEP_STROKE = {
  open: 'stroke-success',
  tight: 'stroke-warning',
  covered: 'stroke-destructive',
}

function sepClass(sep: number) {
  return sep >= 3 ? SEP_STROKE.open : sep >= 1.5 ? SEP_STROKE.tight : SEP_STROKE.covered
}

function qbLook(helmet: string | undefined): { fill: string; stroke: string } {
  switch (helmet) {
    case 'pylon':
      return { fill: 'fill-primary', stroke: 'stroke-chalk' }
    case 'navy':
      return { fill: 'fill-background', stroke: 'stroke-gold' }
    case 'gold':
    case 'hundred':
    case 'year':
      return { fill: 'fill-gold', stroke: 'stroke-chalk' }
    case 'film':
      return { fill: 'fill-chalk', stroke: 'stroke-primary' }
    case 'chalk':
      return { fill: 'fill-primary', stroke: 'stroke-chalk' }
    default:
      return { fill: 'fill-primary', stroke: 'stroke-transparent' }
  }
}

function arcPath(a: Arc): string {
  const from = { x: a.from.x, y: sy(a.from.d) }
  const to = { x: a.to.x, y: sy(a.to.d) }
  const len = Math.hypot(to.x - from.x, to.y - from.y)
  const lift = Math.min(8, 1.5 + len * 0.18)
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 - lift }
  return `M${from.x},${from.y} Q${mid.x},${mid.y} ${to.x},${to.y}`
}

export function Field({
  snap,
  t,
  showRoutes = false,
  pills = false,
  numbers = false,
  onTarget,
  selected = null,
  pressure = null,
  breakRings = false,
  ball = null,
  zones = false,
  manLines = false,
  deepRings = false,
  arcs = [],
  separation,
  callouts = [],
  defenderPos,
  offensePos,
  qbDown = false,
  helmet,
  onSnap,
  highlight = [],
  trail = [],
  burst = null,
  linemen = true,
  className,
  label = 'The field from above. Your offense is at the bottom, moving up.',
}: FieldProps) {
  const ref = useRef<SVGSVGElement>(null)
  const tk = useTextScale(ref)
  // Players grow less than words, so formations don't bunch up on a phone.
  const kp = Math.min(tk, 1.3)
  // Route names sit behind the line, next to their players, so the defense stays in view.
  const routePills = useMemo(() => (pills ? pillLayout(snap, tk) : null), [pills, snap, tk])
  const spec = snap.spec
  const toGoal = toGoalOf(spec)
  const qb = qbAt(t)
  const look = qbLook(helmet)
  const defenders = snap.defense
    .map((d, k) => ({
      d,
      k,
      at: defenderPos?.(k) ?? defenderAt(snap, k, t),
    }))
    .filter(({ d, k }) => linemen || shownWithoutLine(snap, d, k, t))
  const yardLines: { d: number; n: number | null }[] = []
  for (let d = -10; d <= TOP; d += 5) {
    const fromGoal = toGoal - d
    if (fromGoal <= 0 || fromGoal >= 100) continue
    yardLines.push({ d, n: fromGoal % 10 === 0 ? Math.min(fromGoal, 100 - fromGoal) : null })
  }
  const goalInView = toGoal <= TOP
  // The field ends at the back of the end zone; past it is out of bounds.
  const endLine = endLineOf(spec)
  const endZoneTop = endLine != null && endLine < TOP ? sy(endLine) : 0
  const endInView = endZoneTop > 0

  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${FIELD_W} ${TOP - BOTTOM}`}
      // While the play is live a touch is a throw, so the field doesn't scroll. Otherwise it
      // scrolls like the rest of the page.
      className={cx(
        'w-full select-none',
        onTarget != null ? 'touch-none' : 'touch-manipulation',
        className,
      )}
      role="img"
      aria-label={label}
    >
      <rect x={0} y={0} width={FIELD_W} height={TOP - BOTTOM} className="fill-turf" />
      {/* Mowing stripes every five yards. */}
      {Array.from({ length: 10 }, (_, i) => -15 + i * 5)
        .filter((d) => Math.floor(d / 5) % 2 === 0)
        .map((d) => (
          <rect
            key={`m${d}`}
            x={0}
            y={sy(d + 5)}
            width={FIELD_W}
            height={5}
            className="fill-turf-light"
            fillOpacity={0.35}
          />
        ))}
      {goalInView && (
        <g>
          <rect
            x={0}
            y={endZoneTop}
            width={FIELD_W}
            height={Math.max(0, sy(toGoal) - endZoneTop)}
            className="fill-primary"
            fillOpacity={0.22}
          />
          <text
            x={CENTER}
            y={endInView ? (endZoneTop + sy(toGoal)) / 2 : Math.max(2.5, sy(toGoal) - 4)}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={3}
            fontWeight={900}
            letterSpacing={0.4}
            className="fill-chalk"
            fillOpacity={0.35}
          >
            {BRAND.name.toUpperCase()}
          </text>
          <line
            x1={0}
            x2={FIELD_W}
            y1={sy(toGoal)}
            y2={sy(toGoal)}
            className="stroke-chalk"
            strokeWidth={0.3}
          />
        </g>
      )}
      {endInView && (
        <g>
          <rect x={0} y={0} width={FIELD_W} height={endZoneTop} className="fill-background" />
          <line
            x1={0}
            x2={FIELD_W}
            y1={endZoneTop}
            y2={endZoneTop}
            className="stroke-chalk"
            strokeWidth={0.45}
          />
        </g>
      )}
      {yardLines.map(({ d, n }) => (
        <g key={d}>
          <line
            x1={0}
            x2={FIELD_W}
            y1={sy(d)}
            y2={sy(d)}
            className="stroke-chalk"
            strokeOpacity={0.22}
            strokeWidth={0.12}
          />
          {n != null && (
            <>
              <text
                x={4.5}
                y={sy(d)}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={2}
                fontWeight={800}
                className="fill-chalk"
                fillOpacity={0.3}
              >
                {n}
              </text>
              <text
                x={FIELD_W - 4.5}
                y={sy(d)}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={2}
                fontWeight={800}
                className="fill-chalk"
                fillOpacity={0.3}
              >
                {n}
              </text>
            </>
          )}
        </g>
      ))}
      {/* Line of scrimmage in blue, the line to gain in gold. */}
      <line x1={0} x2={FIELD_W} y1={sy(0)} y2={sy(0)} className="stroke-info" strokeWidth={0.28} />
      {spec.distance < toGoal && (
        <line
          x1={0}
          x2={FIELD_W}
          y1={sy(spec.distance)}
          y2={sy(spec.distance)}
          className="stroke-gold"
          strokeWidth={0.28}
        />
      )}

      {zones &&
        defenders.map(({ d, k }) => {
          if (d.role.kind !== 'zone') return null
          const at = d.role.at
          const r = d.role.radius
          return (
            <g key={`z${k}`}>
              <ellipse
                cx={at.x}
                cy={sy(at.d)}
                rx={r * 0.85}
                ry={r * 0.5}
                className="fill-primary stroke-primary"
                fillOpacity={0.08}
                strokeWidth={0.18}
                strokeDasharray="0.7 0.5"
              />
              <text
                x={at.x}
                y={sy(at.d) + r * 0.5 + 1}
                textAnchor="middle"
                fontSize={0.95}
                fontWeight={700}
                className="fill-chalk"
              >
                {zoneName(at)}
              </text>
            </g>
          )
        })}

      {showRoutes &&
        snap.offense.map((runner, i) =>
          runner.slot === 'RB' && snap.backIn ? null : (
            <polyline
              key={`r${i}`}
              points={[runner.start, ...runner.points]
                .map((p) => `${p.x},${sy(Math.min(p.d, TOP))}`)
                .join(' ')}
              fill="none"
              className={highlight.includes(i) ? 'stroke-gold' : 'stroke-chalk'}
              strokeOpacity={highlight.includes(i) ? 1 : 0.6}
              strokeWidth={highlight.includes(i) ? 0.32 : 0.22}
              strokeLinejoin="round"
              markerEnd="url(#dr-arrow)"
            />
          ),
        )}

      {breakRings &&
        snap.eligible.map((i) => {
          const runner = snap.offense[i] as Runner
          const at = breakTime(runner)
          const spot = runner.points[0]
          if (at == null || spot == null) return null
          const lit = t >= at
          // Just broken: the window is open now, so the ring glows gold for a moment.
          const fresh = lit && t - at < 0.6
          return (
            <circle
              key={`b${i}`}
              cx={spot.x}
              cy={sy(spot.d)}
              r={fresh ? 1.5 + (0.6 - (t - at)) * 1.5 : lit ? 1.5 : 1.2}
              fill="none"
              className={cx(fresh ? 'stroke-gold' : 'stroke-chalk', lit && onTarget && 'dr-lit')}
              strokeOpacity={lit ? 1 : 0.4}
              strokeWidth={fresh ? 0.4 : lit ? 0.3 : 0.15}
            />
          )
        })}

      {(linemen ? linemenAt(t) : []).map((p, i) => (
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

      {manLines &&
        defenders.map(({ d, k, at }) => {
          if (d.role.kind !== 'man') return null
          const man = offenseAt(snap, d.role.target, t)
          return (
            <line
              key={`man${k}`}
              x1={at.x}
              y1={sy(at.d)}
              x2={man.x}
              y2={sy(man.d)}
              className="stroke-primary"
              strokeWidth={0.15}
              strokeDasharray="0.5 0.4"
            />
          )
        })}

      {defenders.map(({ d, at }) => {
        const hot = t > 0 && d.role.kind === 'rush' && d.role.free
        const deep = deepRings && d.role.kind === 'zone' && d.role.deep
        return (
          <g key={d.id}>
            <ellipse
              cx={at.x + 0.25}
              cy={sy(at.d) + 0.55}
              rx={0.9}
              ry={0.4}
              className="fill-shadow"
              fillOpacity={0.28}
            />
            {deep && (
              <circle
                cx={at.x}
                cy={sy(at.d)}
                r={1.8}
                fill="none"
                className="stroke-gold"
                strokeWidth={0.25}
              />
            )}
            <text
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
          </g>
        )
      })}

      {pressure != null && (
        <circle
          cx={qb.x}
          cy={sy(qb.d)}
          r={1.3 + 3.4 * Math.max(0, pressure)}
          fill="none"
          className={pressure < 0.3 ? 'stroke-destructive' : 'stroke-warning'}
          strokeWidth={0.3}
          strokeOpacity={0.9}
        />
      )}
      {qbDown ? (
        // Sacked: flat on the turf.
        <ellipse
          cx={qb.x}
          cy={sy(qb.d)}
          rx={1.5 * kp}
          ry={0.6 * kp}
          className={cx(look.fill, 'stroke-destructive')}
          strokeWidth={0.3}
        />
      ) : (
        <>
          <ellipse
            cx={qb.x + 0.3 * kp}
            cy={sy(qb.d) + 0.75 * kp}
            rx={0.95 * kp}
            ry={0.45 * kp}
            className="fill-shadow"
            fillOpacity={0.35}
          />
          <circle
            cx={qb.x}
            cy={sy(qb.d)}
            r={kp}
            className={cx(look.fill, look.stroke)}
            strokeWidth={0.25}
          />
          <text
            x={qb.x}
            y={sy(qb.d)}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={1.1 * kp}
            fontWeight={800}
            className="pointer-events-none fill-primary-foreground"
          >
            Q
          </text>
        </>
      )}

      {snap.offense.map((runner, i) => {
        const at = offensePos?.(i) ?? offenseAt(snap, i, t)
        const n = snap.eligible.indexOf(i)
        const sep = separation?.(i) ?? null
        const picked = selected === i
        return (
          <g key={runner.slot}>
            {sep != null && n >= 0 && (
              <g>
                <circle
                  cx={at.x}
                  cy={sy(at.d)}
                  r={2.3}
                  fill="none"
                  className={sepClass(sep)}
                  strokeWidth={0.3}
                />
                <text
                  x={at.x}
                  y={sy(at.d) + 3.3}
                  textAnchor="middle"
                  fontSize={0.95}
                  fontWeight={800}
                  className="fill-chalk"
                >
                  {sep.toFixed(1)} yd
                </text>
              </g>
            )}
            {picked && (
              <circle
                cx={at.x}
                cy={sy(at.d)}
                r={2}
                fill="none"
                className="stroke-gold"
                strokeWidth={0.35}
              />
            )}
            <ellipse
              cx={at.x + 0.3 * kp}
              cy={sy(at.d) + 0.75 * kp}
              rx={0.95 * kp}
              ry={0.45 * kp}
              className="fill-shadow"
              fillOpacity={0.35}
            />
            <circle
              cx={at.x}
              cy={sy(at.d)}
              r={kp}
              className={highlight.includes(i) ? 'fill-gold' : 'fill-primary'}
            />
            <text
              x={at.x}
              y={sy(at.d)}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={1.1 * kp}
              fontWeight={800}
              className="pointer-events-none fill-primary-foreground"
            >
              {runner.slot === 'RB' ? 'R' : runner.slot}
            </text>
            {numbers && n >= 0 && (
              <g className="pointer-events-none">
                <circle
                  cx={at.x + 1.5 * kp}
                  cy={sy(at.d) + 1.4 * kp}
                  r={0.7 * kp}
                  className="fill-background"
                />
                <text
                  x={at.x + 1.5 * kp}
                  y={sy(at.d) + 1.4 * kp}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={0.85 * kp}
                  fontWeight={800}
                  className="fill-foreground"
                >
                  {runner.slot === 'RB' ? 'C' : n + 1}
                </text>
              </g>
            )}
            {onTarget != null && n >= 0 && (
              <circle
                cx={at.x}
                cy={sy(at.d)}
                r={3.2 * kp}
                fill="transparent"
                className="cursor-pointer"
                onPointerDown={() => onTarget(i)}
              />
            )}
          </g>
        )
      })}

      {routePills?.map((pill) => {
        const { player, near } = pill
        const dx = near.x - player.x
        const dd = near.d - player.d
        const length = Math.hypot(dx, dd)
        const r = pill.h / 2
        return (
          <g key={`p${pill.i}`} className="pointer-events-none">
            {pill.lead && length > kp && (
              <line
                x1={player.x + (dx / length) * kp}
                y1={sy(player.d + (dd / length) * kp)}
                x2={near.x}
                y2={sy(near.d)}
                className="stroke-primary"
                strokeWidth={0.15}
              />
            )}
            <rect
              x={pill.x - pill.w / 2}
              y={sy(pill.d) - r}
              width={pill.w}
              height={pill.h}
              rx={r}
              className="fill-background stroke-primary"
              fillOpacity={0.9}
              strokeWidth={0.12}
            />
            <text
              x={pill.x}
              y={sy(pill.d)}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={1.05 * pill.size}
              fontWeight={700}
              className="fill-foreground"
            >
              <tspan className="fill-primary" fontWeight={900}>
                {pill.tag}
              </tspan>{' '}
              {pill.route}
            </text>
          </g>
        )
      })}

      {arcs.map((a, i) => (
        <g key={`a${i}`}>
          <path
            d={arcPath(a)}
            fill="none"
            className={a.tone === 'read' ? 'stroke-gold' : 'stroke-chalk'}
            strokeWidth={a.tone === 'read' ? 0.4 : 0.25}
            strokeDasharray={a.tone === 'you' ? '0.8 0.6' : undefined}
          />
          <circle
            cx={a.to.x}
            cy={sy(a.to.d)}
            r={0.55}
            className={a.tone === 'read' ? 'fill-gold' : 'fill-chalk'}
          />
          {a.label != null && (
            <text
              x={(a.from.x + a.to.x) / 2}
              y={(sy(a.from.d) + sy(a.to.d)) / 2 - 3}
              textAnchor="middle"
              fontSize={1.15}
              fontWeight={800}
              className={a.tone === 'read' ? 'fill-gold' : 'fill-chalk'}
            >
              {a.label}
            </text>
          )}
        </g>
      ))}

      {burst != null && burst.age >= 0 && burst.age < BURST_TIME && (
        <Burst at={burst.at} tone={burst.tone} age={burst.age} />
      )}

      {trail.map((p, i) => (
        <circle
          key={`tr${i}`}
          cx={p.at.x}
          cy={sy(p.at.d) - (p.h - 2) * 0.35}
          r={0.32 - i * 0.03}
          className="fill-chalk"
          fillOpacity={0.45 - i * 0.07}
        />
      ))}

      {ball != null && <FlyingBall ball={ball} prev={trail[0] ?? null} t={t} />}

      {callouts.map((c, i) => {
        const w = (c.text.length * 0.75 + 1.6) * tk
        const x = Math.min(FIELD_W - w / 2 - 0.5, Math.max(w / 2 + 0.5, c.at.x))
        const y = Math.max(1.6 * tk, sy(c.at.d) - 3)
        return (
          <g key={`c${i}`} className="pointer-events-none">
            <rect
              x={x - w / 2}
              y={y - 1.2 * tk}
              width={w}
              height={2.4 * tk}
              rx={1.2 * tk}
              className={
                c.tone === 'good'
                  ? 'fill-success'
                  : c.tone === 'bad'
                    ? 'fill-destructive'
                    : 'fill-background'
              }
            />
            <text
              x={x}
              y={y}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={1.3 * tk}
              fontWeight={800}
              className={c.tone === 'neutral' ? 'fill-foreground' : 'fill-background'}
            >
              {c.text}
            </text>
          </g>
        )
      })}

      {onSnap != null && <SnapButton at={qb} k={tk} onSnap={onSnap} />}

      <defs>
        <marker
          id="dr-arrow"
          viewBox="0 0 4 4"
          refX={2}
          refY={2}
          markerWidth={3}
          markerHeight={3}
          orient="auto-start-reverse"
        >
          <path d="M0,0 L4,2 L0,4 Z" className="fill-chalk" />
        </marker>
      </defs>
    </svg>
  )
}

const BURST_TIME = 0.6

/** A ring and a few rays where the ball was caught, picked or the quarterback went down. */
function Burst({ at, tone, age }: { at: Pt; tone: 'good' | 'bad' | 'gold'; age: number }) {
  const u = age / BURST_TIME
  const r = 1 + 5 * (1 - (1 - u) ** 2)
  const stroke =
    tone === 'gold' ? 'stroke-gold' : tone === 'good' ? 'stroke-success' : 'stroke-destructive'
  return (
    <g className="pointer-events-none" opacity={1 - u}>
      <circle cx={at.x} cy={sy(at.d)} r={r} fill="none" className={stroke} strokeWidth={0.45} />
      {Array.from({ length: 8 }, (_, k) => {
        const a = (k / 8) * Math.PI * 2
        const r0 = r * 0.55
        const r1 = r * 0.95
        return (
          <line
            key={k}
            x1={at.x + Math.cos(a) * r0}
            y1={sy(at.d) + Math.sin(a) * r0}
            x2={at.x + Math.cos(a) * r1}
            y2={sy(at.d) + Math.sin(a) * r1}
            className={stroke}
            strokeWidth={0.3}
            strokeLinecap="round"
          />
        )
      })}
    </g>
  )
}

/**
 * The ball in the air: its shadow on the turf, the ball lifted by its height and pointed the
 * way it is going, with the laces spinning.
 */
function FlyingBall({
  ball,
  prev,
  t,
}: {
  ball: { at: Pt; h: number }
  prev: { at: Pt; h: number } | null
  t: number
}) {
  const x = ball.at.x
  const y = sy(ball.at.d) - (ball.h - 2) * 0.35
  const grow = Math.max(0, ball.h - 2) * 0.04
  let angle = -90
  if (prev != null) {
    const px = prev.at.x
    const py = sy(prev.at.d) - (prev.h - 2) * 0.35
    if (Math.hypot(x - px, y - py) > 0.02) angle = (Math.atan2(y - py, x - px) * 180) / Math.PI
  }
  const spin = Math.sin(t * 38)
  return (
    <g className="pointer-events-none">
      <ellipse
        cx={x}
        cy={sy(ball.at.d)}
        rx={0.45}
        ry={0.3}
        className="fill-shadow"
        fillOpacity={Math.max(0.15, 0.45 - ball.h * 0.03)}
      />
      <g transform={`translate(${x} ${y}) rotate(${angle})`}>
        <ellipse
          rx={0.62 + grow}
          ry={0.36 + grow * 0.6}
          className="fill-gold stroke-shadow"
          strokeWidth={0.06}
        />
        <line
          x1={-0.22}
          x2={0.22}
          y1={spin * 0.18}
          y2={spin * 0.18}
          className="stroke-chalk"
          strokeWidth={0.07}
          strokeOpacity={0.4 + Math.abs(spin) * 0.6}
        />
      </g>
    </g>
  )
}

/** Words on the field read at least this many pixels tall, so they hold up on a phone. */
const MIN_TEXT_PX = 11

/**
 * How much to grow the field's words and markers. 1 on a laptop; up to 1.5 on a narrow phone,
 * where a yard is only a few pixels.
 */
function useTextScale(ref: RefObject<SVGSVGElement | null>): number {
  const [k, setK] = useState(1)
  useEffect(() => {
    const el = ref.current
    if (el == null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect
      if (box == null || box.width === 0) return
      const yard = Math.min(box.width / FIELD_W, box.height / (TOP - BOTTOM))
      const next = Math.min(1.5, Math.max(1, MIN_TEXT_PX / (yard * 1.05)))
      setK(Math.round(next * 20) / 20)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return k
}

/**
 * The snap, on the field right under the quarterback, so the thumb that snaps it is already
 * close to the receivers. The tap area runs to the bottom edge and is bigger than it looks.
 */
function SnapButton({ at, k, onSnap }: { at: Pt; k: number; onSnap: () => void }) {
  const face = snapFace(at, k)
  const w = face.w
  const h = face.h
  const cy = sy(face.d)
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label="Snap the ball"
      className="cursor-pointer outline-none focus-visible:[&>.snap-face]:stroke-chalk"
      onClick={onSnap}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          onSnap()
        }
      }}
    >
      <rect
        x={at.x - w / 2 - 3}
        y={sy(at.d) - 1.5 * k}
        width={w + 6}
        height={TOP - BOTTOM - (sy(at.d) - 1.5 * k)}
        fill="transparent"
        className="touch-none"
      />
      <rect
        x={at.x - w / 2}
        y={cy - h / 2}
        width={w}
        height={h}
        rx={h / 2}
        className="snap-face animate-pulse fill-gold stroke-transparent motion-reduce:animate-none"
        strokeWidth={0.3}
      />
      <text
        x={at.x}
        y={cy}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={1.6 * k}
        fontWeight={900}
        letterSpacing={0.25}
        className="pointer-events-none fill-background"
      >
        SNAP
      </text>
    </g>
  )
}
