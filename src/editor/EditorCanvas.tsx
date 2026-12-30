import { showsMovement, type ChartLayers } from './chartLayers'
import { legsOf, spotAt } from './chartPlayback'
import { useMemo, type PointerEvent } from 'react'
import { FIELD_LENGTH, FIELD_WIDTH } from '../play/coords'
import { fieldConfig, type FieldConfig } from '../field/fieldConfig'
import { fieldToScreen, fitView, hitTest, screenToField, type Hit, type View } from './hitTest'
import { chartLayout, isLegRef, type ChartPlayer, type EditorState } from './state'
import { WEAK_BELOW, weakPoints } from './confidence'
import { CHART_SIDE_COLORS } from '../theme/playerColors'
import { useThemePalette } from '../theme/useScenePalette'

export interface EditorCanvasProps {
  state: Pick<EditorState, 'source' | 'look' | 'selection'> &
    Partial<Pick<EditorState, 'confidence'>>
  /** Tracked waypoints under this confidence are ringed for the coach to check. */
  weakBelow?: number
  width: number
  height: number
  /** 90 (default) = vertical, offense moving up. 0 = horizontal, offense moving right. */
  rotate?: 0 | 90
  config?: FieldConfig
  /** Yards shown behind and ahead of the line of scrimmage. */
  behind?: number
  ahead?: number
  /** Called on pointerdown with what was hit. The canvas itself never edits the chart. */
  onHit?: (hit: Hit) => void
  /** While the pointer stays down after a hit: where it is, in absolute field yards. */
  onDrag?: (at: { x: number; y: number }) => void
  /** The pointer went up (or was cancelled) after a hit. */
  onDragEnd?: () => void
  /** Which movement is drawn. Default: all of it, with check marks on every player. */
  layers?: ChartLayers
  /** Seconds after the snap, while the play runs: players are drawn where they are then. */
  playT?: number | null
}

function label(p: ChartPlayer, slot: string): string {
  // A tracked play's slots are p1, p2, …: the position says more than the number.
  if (p.ref.side === 'ours')
    return slot.length <= 2 && !/^p\d/.test(slot) ? slot.toUpperCase() : p.position
  if (p.position === 'LB') return slot.charAt(0).toUpperCase()
  if (p.position === 'S') return slot.slice(0, 2).toUpperCase()
  return p.position
}

const round = (v: number) => Math.round(v * 10) / 10

/** Read-only SVG chart of all 22 players and their routes. Drawn in screen px from `View`. */
export function EditorCanvas({
  state,
  width,
  height,
  rotate = 90,
  config = fieldConfig(),
  behind = 15,
  ahead = 25,
  weakBelow = WEAK_BELOW,
  onHit,
  onDrag,
  onDragEnd,
  layers,
  playT = null,
}: EditorCanvasProps) {
  const theme = useThemePalette().editor
  // Field, lines and selection from the theme; each side's players and routes in its player colour.
  const colors = {
    grass: theme.field,
    line: theme.line,
    los: theme.los,
    selected: theme.select,
    weak: theme.weak,
    lost: theme.lost,
    ours: CHART_SIDE_COLORS.ours,
    oursText: CHART_SIDE_COLORS.oursText,
    theirs: CHART_SIDE_COLORS.theirs,
    route: CHART_SIDE_COLORS.ours,
    routeTheirs: CHART_SIDE_COLORS.theirs,
  }
  const layout = useMemo(() => chartLayout(state, config), [state, config])
  const weak = useMemo(
    () =>
      weakPoints(
        { source: state.source, look: state.look, confidence: state.confidence ?? null },
        weakBelow,
      ),
    [state.source, state.look, state.confidence, weakBelow],
  )
  const view: View = useMemo(
    () =>
      fitView(
        width,
        height,
        {
          x0: Math.max(0, layout.los - behind),
          x1: Math.min(FIELD_LENGTH, layout.los + ahead),
        },
        rotate,
      ),
    [width, height, layout.los, behind, ahead, rotate],
  )
  const at = (x: number, y: number) => {
    const { px, py } = fieldToScreen(x, y, view)
    return { px: round(px), py: round(py) }
  }
  const line = (x0: number, y0: number, x1: number, y1: number) => {
    const a = at(x0, y0)
    const b = at(x1, y1)
    return { x1: a.px, y1: a.py, x2: b.px, y2: b.py }
  }

  const yardLines: number[] = []
  for (let x = 10; x <= 110; x += 5) yardLines.push(x)
  const hashLines: number[] = []
  for (let x = 11; x < 110; x += 1) if (x % 5 !== 0) hashLines.push(x)
  const [hashR, hashL] = config.hashY
  const radius = Math.min(18, Math.max(9, 0.9 * view.scale))
  const selection = state.selection
  const isSelected = (p: ChartPlayer) =>
    selection != null && selection.side === p.ref.side && selection.slot === p.ref.slot
  const selectedLeg = isLegRef(selection) ? selection.leg : null
  const ourSide = state.source.side
  const moves = (p: ChartPlayer) => layers == null || showsMovement(p, ourSide, layers)
  const weakShown = weak.filter((w) => {
    if (layers == null) return true
    const p = layout.players.find((q) => q.ref.side === w.ref.side && q.ref.slot === w.ref.slot)
    if (p == null || !moves(p)) return false
    return layers.checks === 'all' || isSelected(p)
  })

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (onHit == null) return
    const box = event.currentTarget.getBoundingClientRect()
    // Keep the pointer while it is down, so a drag that leaves the field still ends here.
    if (onDrag != null || onDragEnd != null)
      event.currentTarget.setPointerCapture?.(event.pointerId)
    onHit(hitTest(state, event.clientX - box.left, event.clientY - box.top, view, config, layout))
  }
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (onDrag == null || !event.currentTarget.hasPointerCapture?.(event.pointerId)) return
    const box = event.currentTarget.getBoundingClientRect()
    onDrag(screenToField(event.clientX - box.left, event.clientY - box.top, view))
  }
  const onPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    if (!event.currentTarget.hasPointerCapture?.(event.pointerId)) return
    event.currentTarget.releasePointerCapture(event.pointerId)
    onDragEnd?.()
  }

  const tl = at(0, FIELD_WIDTH)
  const br = at(FIELD_LENGTH, 0)
  return (
    <svg
      className="editor-canvas"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="application"
      aria-label={`Play chart: ${state.source.name}`}
      style={{ touchAction: 'none', display: 'block', background: colors.grass }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <defs>
        <marker
          id="editor-arrow-ours"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M0 0L10 5L0 10z" fill={colors.route} />
        </marker>
        <marker
          id="editor-arrow-theirs"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M0 0L10 5L0 10z" fill={colors.routeTheirs} />
        </marker>
        <marker
          id="editor-arrow-selected"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M0 0L10 5L0 10z" fill={colors.selected} />
        </marker>
      </defs>
      <g aria-hidden="true">
        <rect
          x={Math.min(tl.px, br.px)}
          y={Math.min(tl.py, br.py)}
          width={Math.abs(br.px - tl.px)}
          height={Math.abs(br.py - tl.py)}
          fill="none"
          stroke={colors.line}
          strokeWidth={2}
        />
        {yardLines.map((x) => (
          <line key={`y${x}`} {...line(x, 0, x, FIELD_WIDTH)} stroke={colors.line} />
        ))}
        {hashLines.map((x) => (
          <g key={`h${x}`}>
            <line {...line(x, hashR - 0.5, x, hashR + 0.5)} stroke={colors.line} />
            <line {...line(x, hashL - 0.5, x, hashL + 0.5)} stroke={colors.line} />
          </g>
        ))}
        <line
          {...line(layout.los, 0, layout.los, FIELD_WIDTH)}
          stroke={colors.los}
          strokeWidth={3}
          data-testid="editor-los"
        />
      </g>
      <g className="editor-routes">
        {layout.players
          .filter((p) => p.points.length > 1 && moves(p))
          .map((p) => {
            const selected = isSelected(p)
            const color = selected
              ? colors.selected
              : p.ref.side === 'ours'
                ? colors.route
                : colors.routeTheirs
            const marker = selected ? 'selected' : p.ref.side
            const points = p.points.map((point) => at(point.x, point.y))
            return (
              <g
                key={`${p.ref.side}:${p.ref.slot}`}
                data-route={`${p.ref.side}:${p.ref.slot}`}
                aria-hidden="true"
              >
                <polyline
                  points={points.map((point) => `${point.px},${point.py}`).join(' ')}
                  fill="none"
                  stroke={color}
                  strokeWidth={selected ? 4 : 2.5}
                  strokeLinejoin="round"
                  markerEnd={`url(#editor-arrow-${marker})`}
                />
                {selected &&
                  points
                    .slice(1)
                    .map((point, leg) => (
                      <circle
                        key={leg}
                        cx={point.px}
                        cy={point.py}
                        r={leg === selectedLeg ? 7 : 5}
                        fill={leg === selectedLeg ? colors.selected : colors.grass}
                        stroke={colors.selected}
                        strokeWidth={2}
                        data-waypoint={leg}
                      />
                    ))}
                {p.labels.map((text, leg) => {
                  const end = points[leg + 1]
                  if (text == null || end == null) return null
                  return (
                    <text
                      key={`l${leg}`}
                      x={end.px + 6}
                      y={end.py - 6}
                      fill={color}
                      fontSize={11}
                      fontFamily="system-ui, sans-serif"
                    >
                      {text}
                    </text>
                  )
                })}
              </g>
            )
          })}
      </g>
      <g className="editor-players">
        {layout.players.map((p) => {
          // While the play runs, each shown layer moves; a hidden one stands at its alignment.
          const spot =
            playT != null && moves(p)
              ? spotAt(p.points, legsOf(p, state.source, state.look), playT)
              : (p.points[0] ?? { x: 0, y: 0 })
          const { px, py } = at(spot.x, spot.y)
          const selected = isSelected(p)
          const name = label(p, p.ref.slot)
          const ours = p.ref.side === 'ours'
          return (
            <g
              key={`${p.ref.side}:${p.ref.slot}`}
              data-player={`${p.ref.side}:${p.ref.slot}`}
              data-selected={selected ? 'true' : undefined}
              role="img"
              aria-label={`${ours ? 'Offense' : 'Defense'} ${p.position}${p.jersey != null ? ` #${p.jersey}` : ''} (${p.ref.slot})${selected ? ', selected' : ''}`}
            >
              {selected && (
                <circle
                  cx={px}
                  cy={py}
                  r={radius + 5}
                  fill="none"
                  stroke={colors.selected}
                  strokeWidth={3}
                />
              )}
              {ours ? (
                <circle
                  cx={px}
                  cy={py}
                  r={radius}
                  fill={colors.ours}
                  stroke={CHART_SIDE_COLORS.oursOutline}
                  strokeWidth={1.5}
                />
              ) : null}
              <text
                x={px}
                y={py}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={ours ? Math.max(9, radius * 0.8) : Math.max(11, radius)}
                fontWeight={700}
                fontFamily="system-ui, sans-serif"
                fill={ours ? colors.oursText : colors.theirs}
              >
                {name}
              </text>
            </g>
          )
        })}
      </g>
      {weakShown.length > 0 && playT == null && (
        <g className="editor-weak">
          {weakShown.map((w) => {
            const p = layout.players.find(
              (q) => q.ref.side === w.ref.side && q.ref.slot === w.ref.slot,
            )
            const point = p?.points[w.ref.leg + 1]
            if (p == null || point == null) return null
            const { px, py } = at(point.x, point.y)
            const color = w.lost ? colors.lost : colors.weak
            const what = w.ref.leg === -1 ? 'alignment' : `waypoint ${w.ref.leg + 1}`
            return (
              <circle
                key={`${w.ref.side}:${w.ref.slot}:${w.ref.leg}`}
                data-weak={`${w.ref.side}:${w.ref.slot}:${w.ref.leg}`}
                data-lost={w.lost ? 'true' : undefined}
                cx={px}
                cy={py}
                r={w.ref.leg === -1 ? radius + 4 : Math.max(6, radius * 0.6)}
                fill="none"
                stroke={color}
                strokeWidth={2.5}
                strokeDasharray={w.lost ? '4 3' : undefined}
                role="img"
                aria-label={`Check ${p.ref.slot} ${what}: ${w.lost ? 'player lost' : `confidence ${Math.round(w.conf * 100)}%`}`}
              />
            )
          })}
        </g>
      )}
    </svg>
  )
}
