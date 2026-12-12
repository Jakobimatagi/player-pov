import type { CompiledPlay } from '../play/types'
import { TEAM_COLOR } from '../theme/playerColors'
import { useThemePalette } from '../theme/useScenePalette'
import { flatPlay } from './flatPlay'

const FIELD_LEN = 120
const FIELD_WID = 53.333

/**
 * Static top-down X's and O's with route polylines, of the play that is open. Used when
 * WebGL is unavailable.
 */
export function Diagram2D({ play }: { play: CompiledPlay }) {
  const colors = useThemePalette().preview
  const data = flatPlay(play)

  return (
    <div className="diagram-card" data-testid="diagram-2d">
      <h2>2D fallback preview</h2>
      <svg
        viewBox={`-4 -4 ${FIELD_LEN + 8} ${FIELD_WID + 8}`}
        width="100%"
        role="img"
        aria-label="Top-down diagram of the play at the snap"
      >
        <rect x={0} y={0} width={FIELD_LEN} height={FIELD_WID} fill={colors.field} />
        <rect x={0} y={0} width={10} height={FIELD_WID} fill={colors.endZone} />
        <rect x={110} y={0} width={10} height={FIELD_WID} fill={colors.endZone} />
        {Array.from({ length: 21 }, (_, i) => {
          const x = 10 + i * 5
          return (
            <line
              key={x}
              x1={x}
              y1={0}
              x2={x}
              y2={FIELD_WID}
              stroke={colors.line}
              strokeWidth={0.15}
            />
          )
        })}
        {data.players.map((player) => {
          const first = player.points[0]
          if (first == null) return null
          const points = player.points.map((wp) => `${wp.x},${FIELD_WID - wp.y}`).join(' ')
          const cx = first.x
          const cy = FIELD_WID - first.y
          const offense = player.team === 'offense'
          return (
            <g key={player.id}>
              <polyline
                points={points}
                fill="none"
                stroke={offense ? colors.routeOffense : colors.routeDefense}
                strokeWidth={0.35}
              />
              {offense ? (
                <circle
                  cx={cx}
                  cy={cy}
                  r={1.1}
                  fill="none"
                  stroke={TEAM_COLOR.offense}
                  strokeWidth={0.45}
                />
              ) : (
                <g stroke={TEAM_COLOR.defense} strokeWidth={0.4}>
                  <line x1={cx - 0.9} y1={cy - 0.9} x2={cx + 0.9} y2={cy + 0.9} />
                  <line x1={cx - 0.9} y1={cy + 0.9} x2={cx + 0.9} y2={cy - 0.9} />
                </g>
              )}
            </g>
          )
        })}
      </svg>
      <p>{data.name}</p>
      {data.players.length === 0 ? (
        <p data-testid="diagram-2d-empty">This play has no players yet.</p>
      ) : !data.hasRoutes ? (
        <p data-testid="diagram-2d-empty">This play has no routes yet.</p>
      ) : null}
    </div>
  )
}
