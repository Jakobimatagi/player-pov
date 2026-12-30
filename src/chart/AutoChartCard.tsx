/**
 * What charting with no taps named on this play: formation, personnel, play type and each
 * receiver's route. Every label can be changed; a change is kept as a correction so the rules
 * can be tuned from real film.
 */
import { PLAY_TYPES, ROUTE_LABELS, type AutoChart } from '../vision/autoChart'
import type { StoredAuto } from '../data/clipTracks'
import { corrected, withCorrection } from './autoChartLabels'
import type { AutoStep } from '../film/autoPlay'

const SELECT =
  'h-8 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:focus-ring dark:bg-control/30'

const STEP_LABEL: Record<AutoStep, string> = {
  snap: 'Snap',
  field: 'Field',
  ball: 'Ball',
  teams: 'Teams',
  players: 'Players',
}

export function AutoChartCard({
  auto,
  onChange,
  names,
}: {
  auto: StoredAuto
  onChange: (next: StoredAuto) => void
  /** Short names for players by track id, e.g. "WR left (outside)". */
  names: (id: string, chart: AutoChart) => string
}) {
  const chart = auto.chart
  const steps = Object.entries(auto.steps) as [AutoStep, string][]
  if (chart == null) {
    return (
      <p className="text-sm text-muted-foreground">
        {auto.stoppedAt
          ? `${STEP_LABEL[auto.stoppedAt]} needed a tap: ${auto.notes[0] ?? ''}`
          : 'Nothing was named on this play.'}
      </p>
    )
  }
  const formation = corrected(auto, 'formation') ?? chart.formation
  const playType = corrected(auto, 'playType') ?? chart.playType
  const runners = chart.players.filter((p) => p.route != null)
  return (
    <div className="grid gap-2 rounded-lg border px-3 py-2" data-testid="auto-chart">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs">
          <span className="text-muted-foreground">Formation</span>
          <input
            className={`${SELECT} w-48`}
            value={formation}
            onChange={(e) =>
              onChange(
                withCorrection(auto, {
                  field: 'formation',
                  auto: chart.formation,
                  coach: e.target.value,
                }),
              )
            }
          />
        </label>
        <span className="text-xs text-muted-foreground">Personnel {chart.personnel}</span>
        <label className="grid gap-1 text-xs">
          <span className="text-muted-foreground">Play type</span>
          <select
            className={SELECT}
            value={playType}
            onChange={(e) =>
              onChange(
                withCorrection(auto, {
                  field: 'playType',
                  auto: chart.playType,
                  coach: e.target.value,
                }),
              )
            }
          >
            {PLAY_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
      </div>
      {runners.length > 0 ? (
        <ul className="grid gap-1 sm:grid-cols-2">
          {runners.map((p) => {
            const route = corrected(auto, 'route', p.id) ?? p.route!
            return (
              <li key={p.id} className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate">{names(p.id, chart)}</span>
                <select
                  className={SELECT}
                  aria-label={`Route for ${names(p.id, chart)}`}
                  value={route}
                  onChange={(e) =>
                    onChange(
                      withCorrection(auto, {
                        field: 'route',
                        id: p.id,
                        auto: p.route!,
                        coach: e.target.value,
                      }),
                    )
                  }
                >
                  {ROUTE_LABELS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </li>
            )
          })}
        </ul>
      ) : null}
      {auto.kickGuess ? (
        <div className="flex flex-wrap items-center gap-2 text-xs" role="status">
          <span>This looks like a {auto.kickGuess}: check it.</span>
          <button
            type="button"
            className="rounded-md border px-2 py-1 hover:bg-muted"
            onClick={() =>
              onChange({
                ...withCorrection(auto, { field: 'kick', auto: auto.kickGuess!, coach: 'none' }),
                kickGuess: null,
              })
            }
          >
            This is a normal play
          </button>
        </div>
      ) : null}
      {auto.snapConfidence != null && auto.snapConfidence < 0.5 ? (
        <p className="text-xs" role="status">
          The snap was a close call: check it on the film and set it if it is off.
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {steps
          .map(
            ([k, v]) =>
              `${STEP_LABEL[k]}: ${v === 'film' ? 'from the film' : v === 'hint' ? 'from your input' : 'tapped'}`,
          )
          .join(' · ')}
        {auto.corrections.length > 0 ? ` · ${auto.corrections.length} fixed by you` : ''}
      </p>
    </div>
  )
}
