/**
 * What charting with no taps named on this play: formation, personnel, play type and each
 * receiver's route. Every label can be changed; a change is kept as a correction so the rules
 * can be tuned from real film.
 */
import { PLAY_TYPES, ROUTE_LABELS, type AutoChart } from '../vision/autoChart'
import type { StoredAuto } from '../data/clipTracks'
import { corrected, withCorrection } from './autoChartLabels'
import { isRun } from './cleanDiagram'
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

const YARD_FROM: Record<'goal line' | 'numbers' | 'last play', string> = {
  'goal line': 'Read from the goal line',
  numbers: 'Read from the painted numbers',
  'last play': 'Carried over from the last play',
}

/** The line of scrimmage: what the film read, or a guess the coach sets once. */
function YardLineField({
  auto,
  breakdownYard,
  onChange,
}: {
  auto: StoredAuto
  breakdownYard: number | null
  onChange: (next: StoredAuto) => void
}) {
  const fix = corrected(auto, 'yardLine')
  const coach = fix != null && fix !== '' ? Number(fix) : null
  const film = auto.yard?.from ? auto.yard.line : null
  const value = coach ?? film ?? breakdownYard ?? auto.yard?.line ?? null
  if (value == null) return null
  const half = value <= 50 ? 'own' : 'opp'
  const n = value <= 50 ? value : 100 - value
  const set = (h: 'own' | 'opp', yards: number) => {
    const y = Math.max(1, Math.min(50, Math.round(yards)))
    const v = y === 50 ? 50 : h === 'own' ? y : 100 - y
    onChange(
      withCorrection(auto, {
        field: 'yardLine',
        auto: String(auto.yard?.line ?? ''),
        coach: String(v),
      }),
    )
  }
  const from =
    coach != null
      ? 'Set by you'
      : film != null
        ? YARD_FROM[auto.yard!.from!]
        : breakdownYard != null
          ? 'From your breakdown'
          : "A guess: the film didn't show which yard line this is. Set it once."
  return (
    <div className="grid gap-1 text-xs">
      <span className="text-muted-foreground">Line of scrimmage</span>
      <div className="flex items-center gap-1.5">
        <select
          className={SELECT}
          aria-label="Line of scrimmage half"
          value={half}
          disabled={n === 50}
          onChange={(e) => set(e.target.value as 'own' | 'opp', n)}
        >
          <option value="own">Own</option>
          <option value="opp">Opp</option>
        </select>
        <input
          className={`${SELECT} w-16`}
          type="number"
          min={1}
          max={50}
          aria-label="Line of scrimmage yard line"
          value={n}
          onChange={(e) => {
            const v = Number(e.target.value)
            if (Number.isFinite(v) && v >= 1) set(half, v)
          }}
        />
      </div>
      <span
        className="text-muted-foreground"
        {...(coach == null && film == null && breakdownYard == null ? { role: 'status' } : {})}
      >
        {from}
      </span>
    </div>
  )
}

export function AutoChartCard({
  auto,
  onChange,
  names,
  breakdownYard = null,
}: {
  auto: StoredAuto
  onChange: (next: StoredAuto) => void
  /** Short names for players by track id, e.g. "WR left (outside)". */
  names: (id: string, chart: AutoChart) => string
  /** The line of scrimmage from the coach's own breakdown, 0 to 100, when it has one. */
  breakdownYard?: number | null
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
        <span className="text-xs font-medium" data-testid="run-or-pass">
          {isRun(playType) ? 'Run' : 'Pass'}
          {corrected(auto, 'playType') == null && chart.playTypeConfidence < 0.3 ? (
            <span className="font-normal text-muted-foreground"> (a close call: check it)</span>
          ) : null}
        </span>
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
        <YardLineField auto={auto} breakdownYard={breakdownYard} onChange={onChange} />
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
