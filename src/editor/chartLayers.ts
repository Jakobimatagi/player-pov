/**
 * Which layers of a charted play are drawn, so a coach can check one at a time: the receivers'
 * and backs' routes, each line, and the rest of the defense. Hiding a layer hides its movement
 * only: its players stay drawn where they lined up at the snap. Display only; the saved chart
 * never changes. Pure.
 */
import type { Position } from '../play/types'
import type { PlaySide } from '../play/sourceTypes'
import type { ChartPlayer } from './state'

export type ChartLayer = 'routes' | 'offenseLine' | 'defenseLine' | 'restOfDefense'

export interface ChartLayers {
  routes: boolean
  offenseLine: boolean
  defenseLine: boolean
  restOfDefense: boolean
  /** Check marks on tracked points: for every player, or only the selected one. */
  checks: 'all' | 'selected'
}

export const ALL_LAYERS: ChartLayers = {
  routes: true,
  offenseLine: true,
  defenseLine: true,
  restOfDefense: true,
  checks: 'selected',
}

export const ONLY_ROUTES: Omit<ChartLayers, 'checks'> = {
  routes: true,
  offenseLine: false,
  defenseLine: false,
  restOfDefense: false,
}

export const ONLY_DEFENSE: Omit<ChartLayers, 'checks'> = {
  routes: false,
  offenseLine: false,
  defenseLine: true,
  restOfDefense: true,
}

export const LAYER_LABEL: Record<ChartLayer, string> = {
  routes: 'Routes',
  offenseLine: 'Offensive line',
  defenseLine: 'Defensive line',
  restOfDefense: 'Rest of defense',
}

const OFFENSE_LINE = new Set<Position>(['LT', 'LG', 'C', 'RG', 'RT'])
const DEFENSE_LINE = new Set<Position>(['DT', 'DE', 'NT'])

/** The layer a player's movement belongs to. `ourSide` is the side of the play being charted. */
export function layerOf(p: Pick<ChartPlayer, 'ref' | 'position'>, ourSide: PlaySide): ChartLayer {
  const offense = (p.ref.side === 'ours') === (ourSide === 'offense')
  if (offense) return OFFENSE_LINE.has(p.position) ? 'offenseLine' : 'routes'
  return DEFENSE_LINE.has(p.position) ? 'defenseLine' : 'restOfDefense'
}

/** Whether a player's movement is drawn. */
export function showsMovement(
  p: Pick<ChartPlayer, 'ref' | 'position'>,
  ourSide: PlaySide,
  layers: ChartLayers,
): boolean {
  return layers[layerOf(p, ourSide)]
}

/** The layers set to exactly one preset, keeping how check marks are shown. */
export function withPreset(layers: ChartLayers, preset: Omit<ChartLayers, 'checks'>): ChartLayers {
  return { ...preset, checks: layers.checks }
}

/** "Only routes", "Only defense", "Everything", or null when the layers match none. */
export function presetName(
  layers: ChartLayers,
): 'Only routes' | 'Only defense' | 'Everything' | null {
  const same = (p: Omit<ChartLayers, 'checks'>) =>
    (Object.keys(p) as ChartLayer[]).every((k) => p[k] === layers[k])
  if (same(ONLY_ROUTES)) return 'Only routes'
  if (same(ONLY_DEFENSE)) return 'Only defense'
  if (same(ALL_LAYERS)) return 'Everything'
  return null
}
