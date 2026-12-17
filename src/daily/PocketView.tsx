import { type ReactNode, useMemo } from 'react'
import { toGoalOf } from './daily'
import { defenderAt, endLineOf, linemenAt, offenseAt, qbAt, type Snap } from './engine'
import { shownWithoutLine } from './linemen'
import { FIELD_W, type Pt } from './field'
import type { Runner } from './plays'
import { cx } from './cx'

/**
 * In the pocket: the same snap as the 2D board, seen from just behind and above the
 * quarterback's shoulder. It is drawn from the same positions in yards, so what you see here
 * is exactly what the board shows. Players are flat cut-outs that grow as they come closer;
 * the ball rises and falls with its real height.
 */

const W = 100
const H = 58
/** Screen y of the horizon. */
const HORIZON = 14
/** Camera height in yards, how far behind the quarterback it sits, and how far right. */
const CAM_H = 4
const CAM_BACK = 7
const CAM_SIDE = 1.4
/** Focal lengths: across is tighter than up and down, so the whole width fits at the line. */
const FX = 27
const FY = 56
const NEAR = 1.5

interface Cam {
  x: number
  d: number
}

interface Proj {
  x: number
  y: number
  /** Screen units per yard at this depth. */
  s: number
  z: number
}

function project(cam: Cam, p: Pt, h = 0): Proj | null {
  const z = p.d - cam.d
  if (z < NEAR) return null
  return {
    x: W / 2 + (FX * (p.x - cam.x)) / z,
    y: HORIZON + (FY * (CAM_H - h)) / z,
    s: FY / z,
    z,
  }
}

export interface PocketViewProps {
  snap: Snap
  t: number
  showRoutes?: boolean
  numbers?: boolean
  onTarget?: (i: number) => void
  pressure?: number | null
  breakRings?: boolean
  ball?: { at: Pt; h: number } | null
  trail?: readonly { at: Pt; h: number }[]
  burst?: { at: Pt; tone: 'good' | 'bad' | 'gold'; age: number } | null
  defenderPos?: (k: number) => Pt
  offensePos?: (i: number) => Pt
  qbDown?: boolean
  linemen?: boolean
  /** Bob the players' legs: the play is running. */
  moving?: boolean
  /** Where the camera drifts toward while the ball is in the air. */
  follow?: Pt | null
  className?: string
  children?: ReactNode
}

type Kit = 'offense' | 'qb' | 'defense' | 'hot' | 'line'

const BODY: Record<Kit, string> = {
  offense: 'fill-primary',
  qb: 'fill-primary',
  defense: 'fill-chalk',
  hot: 'fill-destructive',
  line: 'fill-primary',
}
const HELMET: Record<Kit, string> = {
  offense: 'fill-primary-foreground',
  qb: 'fill-gold',
  defense: 'fill-muted-foreground',
  hot: 'fill-destructive',
  line: 'fill-primary-foreground',
}
const LETTER: Record<Kit, string> = {
  offense: 'fill-primary-foreground',
  qb: 'fill-primary-foreground',
  defense: 'fill-background',
  hot: 'fill-background',
  line: 'fill-primary-foreground',
}

interface Body {
  key: string
  at: Proj
  kit: Kit
  letter: string
  badge?: string
  target?: number
  down?: boolean
  phase: number
  faint?: boolean
}

function breakTime(runner: Runner): number | null {
  if (runner.points.length < 2) return null
  const first = runner.points[0] as Pt
  return 0.12 + Math.hypot(first.x - runner.start.x, first.d - runner.start.d) / runner.speed
}

/** Crowd specks in the stands, fixed so they don't flicker. */
const CROWD = Array.from({ length: 140 }, (_, i) => ({
  x: ((i * 61) % 1000) / 10,
  y: HORIZON - 1.2 - ((i * 37) % 70) / 10,
  r: 0.28 + ((i * 17) % 5) / 30,
}))

export function PocketView({
  snap,
  t,
  showRoutes = false,
  numbers = false,
  onTarget,
  pressure = null,
  breakRings = false,
  ball = null,
  trail = [],
  burst = null,
  defenderPos,
  offensePos,
  qbDown = false,
  linemen = true,
  moving = false,
  follow = null,
  className,
  children,
}: PocketViewProps) {
  const spec = snap.spec
  const qb = qbAt(t)
  // The camera rides with the quarterback's drop, and leans toward a thrown ball.
  const cam: Cam = useMemo(() => {
    const base = { x: qb.x + CAM_SIDE, d: qb.d - CAM_BACK }
    if (follow == null) return base
    const lean = Math.min(1, Math.max(0, (follow.d - qb.d) / 30))
    return {
      x: base.x + (follow.x - base.x) * 0.35 * lean,
      d: base.d + Math.max(0, follow.d - qb.d) * 0.3 * lean,
    }
  }, [qb.x, qb.d, follow])

  const toGoal = toGoalOf(spec)
  const endLine = endLineOf(spec) ?? toGoal + 10
  const far = Math.min(endLine, cam.d + 70)
  const near = cam.d + NEAR + 0.5

  const ground = (x: number, d: number) => project(cam, { x, d })
  const quad = (d0: number, d1: number, x0 = 0, x1 = FIELD_W): string | null => {
    const a = ground(x0, d0)
    const b = ground(x1, d0)
    const c = ground(x1, d1)
    const e = ground(x0, d1)
    if (a == null || b == null || c == null || e == null) return null
    return `${a.x},${a.y} ${b.x},${b.y} ${c.x},${c.y} ${e.x},${e.y}`
  }
  const hline = (d: number) => {
    const a = ground(0, d)
    const b = ground(FIELD_W, d)
    return a == null || b == null ? null : { x1: a.x, x2: b.x, y: a.y, s: a.s }
  }

  // Turf, mowing stripes and the end zone.
  const stripes: string[] = []
  const start = Math.floor(near / 5) * 5
  for (let d = start; d < far; d += 5) {
    if (Math.floor(d / 5) % 2 !== 0) continue
    const q = quad(Math.max(d, near), Math.min(d + 5, far))
    if (q != null) stripes.push(q)
  }
  const lines: { d: number; n: number | null }[] = []
  for (let d = start; d <= far; d += 5) {
    if (d < near) continue
    const fromGoal = toGoal - d
    if (fromGoal <= 0 || fromGoal >= 100) continue
    lines.push({ d, n: fromGoal % 10 === 0 ? Math.min(fromGoal, 100 - fromGoal) : null })
  }

  // Everyone on the field, far to near, so the closer ones stand in front.
  const bodies: Body[] = []
  snap.defense.forEach((d, k) => {
    if (!linemen && !shownWithoutLine(snap, d, k, t)) return
    const at = project(cam, defenderPos?.(k) ?? defenderAt(snap, k, t))
    if (at == null) return
    const hot = t > 0 && d.role.kind === 'rush' && d.role.free
    bodies.push({ key: d.id, at, kit: hot ? 'hot' : 'defense', letter: d.label, phase: k })
  })
  if (linemen) {
    linemenAt(t).forEach((p, i) => {
      const at = project(cam, p)
      if (at != null) bodies.push({ key: `ol${i}`, at, kit: 'line', letter: '', phase: i + 3 })
    })
  }
  snap.offense.forEach((runner, i) => {
    const at = project(cam, offensePos?.(i) ?? offenseAt(snap, i, t))
    if (at == null) return
    const n = snap.eligible.indexOf(i)
    bodies.push({
      key: runner.slot,
      at,
      kit: 'offense',
      letter: runner.slot === 'RB' ? 'R' : runner.slot,
      badge: numbers && n >= 0 ? (runner.slot === 'RB' ? 'C' : String(n + 1)) : undefined,
      target: n >= 0 ? i : undefined,
      phase: i * 2,
    })
  })
  const qbAtScreen = project(cam, qb)
  if (qbAtScreen != null)
    bodies.push({
      key: 'qb',
      at: qbAtScreen,
      kit: 'qb',
      letter: 'Q',
      down: qbDown,
      phase: 0,
      faint: true,
    })
  bodies.sort((a, b) => b.at.z - a.at.z)

  const ballAt = ball == null ? null : project(cam, ball.at, ball.h)
  const ballShadow = ball == null ? null : project(cam, ball.at)
  const prevBall = trail[0] == null ? null : project(cam, trail[0].at, trail[0].h)
  const scrimmage = hline(0)
  const sticks = spec.distance < toGoal ? hline(spec.distance) : null
  const goal = toGoal <= far ? hline(toGoal) : null
  const endZone = toGoal < far ? quad(Math.max(toGoal, near), Math.min(endLine, far)) : null
  const qbGround = ground(qb.x, qb.d)

  return (
    <div className={cx('relative', className)}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={cx(
          'block w-full select-none',
          onTarget != null ? 'touch-none' : 'touch-manipulation',
        )}
        role="img"
        aria-label="In the pocket: the field from just behind your quarterback, looking downfield."
      >
        {/* Sky, stands and lights. */}
        <rect x={0} y={0} width={W} height={HORIZON + 1} className="fill-background" />
        <rect
          x={0}
          y={HORIZON - 8.5}
          width={W}
          height={9.5}
          className="fill-muted"
          fillOpacity={0.9}
        />
        {CROWD.map((c, i) => (
          <circle
            key={i}
            cx={c.x}
            cy={c.y}
            r={c.r}
            className={i % 5 === 0 ? 'fill-primary' : 'fill-muted-foreground'}
            fillOpacity={0.35}
          />
        ))}
        {[12, 36, 64, 88].map((x) => (
          <g key={x}>
            <rect x={x - 3} y={1} width={6} height={1.6} rx={0.4} className="fill-chalk" />
            <circle cx={x} cy={1.8} r={5} className="fill-chalk" fillOpacity={0.06} />
          </g>
        ))}

        <rect x={0} y={HORIZON} width={W} height={H - HORIZON} className="fill-turf" />
        {stripes.map((pts, i) => (
          <polygon key={i} points={pts} className="fill-turf-light" fillOpacity={0.35} />
        ))}
        {endZone != null && <polygon points={endZone} className="fill-primary" fillOpacity={0.3} />}

        {/* Sidelines. */}
        {[0, FIELD_W].map((x) => {
          const a = ground(x, near)
          const b = ground(x, far)
          return a == null || b == null ? null : (
            <line
              key={x}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              className="stroke-chalk"
              strokeWidth={0.5}
            />
          )
        })}
        {lines.map(({ d, n }) => {
          const l = hline(d)
          if (l == null) return null
          const left = ground(10, d)
          const right = ground(FIELD_W - 10, d)
          return (
            <g key={d}>
              <line
                x1={l.x1}
                x2={l.x2}
                y1={l.y}
                y2={l.y}
                className="stroke-chalk"
                strokeOpacity={0.45}
                strokeWidth={Math.max(0.08, 0.12 * l.s)}
              />
              {n != null &&
                left != null &&
                right != null &&
                [left, right].map((p, i) => (
                  <text
                    key={i}
                    x={p.x}
                    y={p.y}
                    textAnchor="middle"
                    dominantBaseline="text-after-edge"
                    fontSize={Math.min(6, 1.8 * p.s)}
                    fontWeight={800}
                    className="fill-chalk"
                    fillOpacity={0.4}
                  >
                    {n}
                  </text>
                ))}
            </g>
          )
        })}
        {goal != null && (
          <line
            x1={goal.x1}
            x2={goal.x2}
            y1={goal.y}
            y2={goal.y}
            className="stroke-chalk"
            strokeWidth={Math.max(0.2, 0.3 * goal.s)}
          />
        )}
        {scrimmage != null && (
          <line
            x1={scrimmage.x1}
            x2={scrimmage.x2}
            y1={scrimmage.y}
            y2={scrimmage.y}
            className="stroke-info"
            strokeWidth={Math.max(0.2, 0.25 * scrimmage.s)}
          />
        )}
        {sticks != null && (
          <line
            x1={sticks.x1}
            x2={sticks.x2}
            y1={sticks.y}
            y2={sticks.y}
            className="stroke-gold"
            strokeWidth={Math.max(0.2, 0.25 * sticks.s)}
          />
        )}

        {showRoutes &&
          snap.offense.map((runner, i) => {
            if (runner.slot === 'RB' && snap.backIn) return null
            const pts = [runner.start, ...runner.points]
              .map((p) => ground(p.x, Math.min(p.d, far)))
              .filter((p): p is Proj => p != null)
            if (pts.length < 2) return null
            return (
              <polyline
                key={`r${i}`}
                points={pts.map((p) => `${p.x},${p.y}`).join(' ')}
                fill="none"
                className="stroke-chalk"
                strokeOpacity={0.75}
                strokeWidth={0.35}
                strokeDasharray="1.2 0.8"
                strokeLinejoin="round"
              />
            )
          })}

        {breakRings &&
          snap.eligible.map((i) => {
            const runner = snap.offense[i] as Runner
            const at = breakTime(runner)
            const spot = runner.points[0]
            if (at == null || spot == null) return null
            const p = ground(spot.x, spot.d)
            if (p == null) return null
            const lit = t >= at
            const fresh = lit && t - at < 0.6
            const r = fresh ? 1.6 + (0.6 - (t - at)) * 1.5 : lit ? 1.5 : 1.2
            return (
              <ellipse
                key={`b${i}`}
                cx={p.x}
                cy={p.y}
                rx={(r * FX) / p.z}
                ry={(r * FY * 0.3) / p.z}
                fill="none"
                className={cx(fresh ? 'stroke-gold' : 'stroke-chalk', lit && onTarget && 'dr-lit')}
                strokeOpacity={lit ? 1 : 0.4}
                strokeWidth={fresh ? 0.5 : 0.3}
              />
            )
          })}

        {pressure != null && qbGround != null && (
          <ellipse
            cx={qbGround.x}
            cy={qbGround.y}
            rx={((1.3 + 3.4 * Math.max(0, pressure)) * FX) / qbGround.z}
            ry={((1.3 + 3.4 * Math.max(0, pressure)) * FY * 0.3) / qbGround.z}
            fill="none"
            className={pressure < 0.3 ? 'stroke-destructive' : 'stroke-warning'}
            strokeWidth={0.45}
          />
        )}

        {burst != null && burst.age >= 0 && burst.age < 0.6 && (
          <GroundBurst cam={cam} at={burst.at} tone={burst.tone} age={burst.age} />
        )}

        {ballShadow != null && (
          <ellipse
            cx={ballShadow.x}
            cy={ballShadow.y}
            rx={0.35 * ballShadow.s}
            ry={0.12 * ballShadow.s}
            className="fill-shadow"
            fillOpacity={0.35}
          />
        )}

        {bodies.map((b) => (
          <Figure key={b.key} body={b} t={t} moving={moving} onTarget={onTarget} />
        ))}

        {trail.map((p, i) => {
          const at = project(cam, p.at, p.h)
          return at == null ? null : (
            <circle
              key={`tr${i}`}
              cx={at.x}
              cy={at.y}
              r={Math.max(0.15, (0.16 - i * 0.02) * at.s)}
              className="fill-chalk"
              fillOpacity={0.5 - i * 0.08}
            />
          )
        })}
        {ballAt != null && <PocketBall at={ballAt} prev={prevBall} t={t} />}

        {/* Receivers out of view: a tab at the edge, so you can still throw to them. */}
        {snap.offense.map((runner, i) => {
          const n = snap.eligible.indexOf(i)
          if (n < 0) return null
          const at = project(cam, offensePos?.(i) ?? offenseAt(snap, i, t))
          if (at == null || (at.x > 2 && at.x < W - 2)) return null
          const left = at.x <= 2
          const y = Math.min(H - 4, Math.max(HORIZON + 2, at.y - 1.5 * at.s))
          return (
            <g
              key={`edge${i}`}
              className={onTarget != null ? 'cursor-pointer' : 'pointer-events-none'}
              onPointerDown={onTarget != null ? () => onTarget(i) : undefined}
            >
              <path
                d={
                  left
                    ? `M0.5,${y} L3,${y - 2.4} L8,${y - 2.4} L8,${y + 2.4} L3,${y + 2.4} Z`
                    : `M${W - 0.5},${y} L${W - 3},${y - 2.4} L${W - 8},${y - 2.4} L${W - 8},${y + 2.4} L${W - 3},${y + 2.4} Z`
                }
                className="fill-primary stroke-chalk"
                strokeWidth={0.2}
              />
              <text
                x={left ? 5.2 : W - 5.2}
                y={y}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={2.2}
                fontWeight={900}
                className="fill-primary-foreground"
              >
                {runner.slot === 'RB' ? 'R' : runner.slot}
              </text>
            </g>
          )
        })}
      </svg>
      {children}
    </div>
  )
}

/** A player as a flat cut-out standing on his spot: shadow, legs, jersey, helmet. */
function Figure({
  body,
  t,
  moving,
  onTarget,
}: {
  body: Body
  t: number
  moving: boolean
  onTarget?: (i: number) => void
}) {
  const { at, kit } = body
  const s = at.s
  const x = at.x
  const y = at.y
  if (x < -6 * s || x > W + 6 * s) return null
  if (body.down) {
    return (
      <g opacity={body.faint === true ? 0.8 : 1}>
        <ellipse
          cx={x}
          cy={y}
          rx={1.1 * s}
          ry={0.3 * s}
          className="fill-shadow"
          fillOpacity={0.4}
        />
        <rect
          x={x - 0.9 * s}
          y={y - 0.45 * s}
          width={1.5 * s}
          height={0.45 * s}
          rx={0.2 * s}
          className={BODY[kit]}
        />
        <circle cx={x + 0.75 * s} cy={y - 0.25 * s} r={0.26 * s} className={HELMET[kit]} />
      </g>
    )
  }
  const bigger = kit === 'line' ? 1.25 : 1
  const w = 0.75 * s * bigger
  const stride = moving ? Math.sin(t * 13 + body.phase) * 0.12 * s : 0
  const hit = body.target
  return (
    <g opacity={body.faint === true ? 0.55 : 1}>
      <ellipse
        cx={x}
        cy={y}
        rx={0.6 * s * bigger}
        ry={0.16 * s}
        className="fill-shadow"
        fillOpacity={0.35}
      />
      {/* Legs. */}
      <rect
        x={x - w * 0.42 + stride}
        y={y - 0.75 * s}
        width={w * 0.32}
        height={0.75 * s}
        rx={0.08 * s}
        className="fill-shadow"
        fillOpacity={0.7}
      />
      <rect
        x={x + w * 0.1 - stride}
        y={y - 0.75 * s}
        width={w * 0.32}
        height={0.75 * s}
        rx={0.08 * s}
        className="fill-shadow"
        fillOpacity={0.7}
      />
      {/* Jersey. */}
      <rect
        x={x - w / 2}
        y={y - 1.6 * s}
        width={w}
        height={0.95 * s}
        rx={0.22 * s}
        className={cx(BODY[kit], 'stroke-shadow')}
        strokeWidth={Math.min(0.25, 0.03 * s)}
      />
      {body.letter !== '' && s > 0.9 && (
        <text
          x={x}
          y={y - 1.12 * s}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={0.55 * s}
          fontWeight={900}
          className={cx('pointer-events-none', LETTER[kit])}
        >
          {body.letter}
        </text>
      )}
      {/* Helmet. */}
      <circle
        cx={x}
        cy={y - 1.85 * s}
        r={0.27 * s * bigger}
        className={cx(HELMET[kit], 'stroke-shadow')}
        strokeWidth={Math.min(0.2, 0.03 * s)}
      />
      {body.badge != null && (
        <g className="pointer-events-none">
          <circle
            cx={x}
            cy={y - 1.85 * s - Math.max(2, 0.75 * s)}
            r={Math.max(1.3, 0.32 * s)}
            className="fill-background stroke-gold"
            strokeWidth={0.25}
          />
          <text
            x={x}
            y={y - 1.85 * s - Math.max(2, 0.75 * s)}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={Math.max(1.6, 0.4 * s)}
            fontWeight={900}
            className="fill-foreground"
          >
            {body.badge}
          </text>
        </g>
      )}
      {onTarget != null && hit != null && (
        <rect
          x={x - Math.max(3.5, 0.9 * s)}
          y={y - 2.4 * s - 2.5}
          width={2 * Math.max(3.5, 0.9 * s)}
          height={2.4 * s + 3.5}
          fill="transparent"
          className="cursor-pointer"
          onPointerDown={() => onTarget(hit)}
        />
      )}
    </g>
  )
}

function PocketBall({ at, prev, t }: { at: Proj; prev: Proj | null; t: number }) {
  let angle = -60
  if (prev != null && Math.hypot(at.x - prev.x, at.y - prev.y) > 0.02)
    angle = (Math.atan2(at.y - prev.y, at.x - prev.x) * 180) / Math.PI
  const r = Math.max(0.5, 0.3 * at.s)
  const spin = Math.sin(t * 38)
  return (
    <g className="pointer-events-none" transform={`translate(${at.x} ${at.y}) rotate(${angle})`}>
      <ellipse rx={r} ry={r * 0.6} className="fill-gold stroke-shadow" strokeWidth={0.1} />
      <line
        x1={-r * 0.35}
        x2={r * 0.35}
        y1={spin * r * 0.3}
        y2={spin * r * 0.3}
        className="stroke-chalk"
        strokeWidth={Math.max(0.08, r * 0.12)}
        strokeOpacity={0.4 + Math.abs(spin) * 0.6}
      />
    </g>
  )
}

function GroundBurst({
  cam,
  at,
  tone,
  age,
}: {
  cam: Cam
  at: Pt
  tone: 'good' | 'bad' | 'gold'
  age: number
}) {
  const p = project(cam, at)
  if (p == null) return null
  const u = age / 0.6
  const r = 1 + 5 * (1 - (1 - u) ** 2)
  const stroke =
    tone === 'gold' ? 'stroke-gold' : tone === 'good' ? 'stroke-success' : 'stroke-destructive'
  return (
    <g className="pointer-events-none" opacity={1 - u}>
      <ellipse
        cx={p.x}
        cy={p.y}
        rx={(r * FX) / p.z}
        ry={(r * FY * 0.3) / p.z}
        fill="none"
        className={stroke}
        strokeWidth={0.6}
      />
      <ellipse
        cx={p.x}
        cy={p.y - 1.2 * p.s}
        rx={(r * 0.5 * FX) / p.z}
        ry={(r * 0.5 * FX) / p.z}
        fill="none"
        className={stroke}
        strokeWidth={0.35}
      />
    </g>
  )
}
