/** Toggles for what the chart draws: each layer's movement, presets, and where check marks show. */
import { cn } from '@/lib/utils'
import {
  ALL_LAYERS,
  LAYER_LABEL,
  ONLY_DEFENSE,
  ONLY_ROUTES,
  presetName,
  withPreset,
  type ChartLayer,
  type ChartLayers,
} from '../editor/chartLayers'

const CHIP = 'rounded-full border px-2.5 py-1 text-xs'

export function LayerFilters({
  layers,
  onChange,
}: {
  layers: ChartLayers
  onChange: (next: ChartLayers) => void
}) {
  const preset = presetName(layers)
  const on = (active: boolean) =>
    cn(CHIP, active ? 'border-primary bg-primary/10' : 'hover:bg-muted')
  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      role="group"
      aria-label="What the chart shows"
    >
      {(Object.keys(LAYER_LABEL) as ChartLayer[]).map((k) => (
        <button
          key={k}
          type="button"
          className={on(layers[k])}
          aria-pressed={layers[k]}
          onClick={() => onChange({ ...layers, [k]: !layers[k] })}
        >
          {LAYER_LABEL[k]}
        </button>
      ))}
      <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
      <button
        type="button"
        className={on(preset === 'Only routes')}
        aria-pressed={preset === 'Only routes'}
        onClick={() => onChange(withPreset(layers, ONLY_ROUTES))}
      >
        Only routes
      </button>
      <button
        type="button"
        className={on(preset === 'Only defense')}
        aria-pressed={preset === 'Only defense'}
        onClick={() => onChange(withPreset(layers, ONLY_DEFENSE))}
      >
        Only defense
      </button>
      <button
        type="button"
        className={on(preset === 'Everything')}
        aria-pressed={preset === 'Everything'}
        onClick={() => onChange(withPreset(layers, ALL_LAYERS))}
      >
        Everything
      </button>
      <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
      <button
        type="button"
        className={on(layers.checks === 'all')}
        aria-pressed={layers.checks === 'all'}
        onClick={() =>
          onChange({ ...layers, checks: layers.checks === 'all' ? 'selected' : 'all' })
        }
      >
        Check marks on everyone
      </button>
    </div>
  )
}
