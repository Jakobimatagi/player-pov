import { describe, expect, it } from 'vitest'
import {
  ALL_LAYERS,
  ONLY_DEFENSE,
  ONLY_ROUTES,
  layerOf,
  presetName,
  showsMovement,
  withPreset,
} from '../src/editor/chartLayers'
import type { Position } from '../src/play/types'

const p = (side: 'ours' | 'theirs', position: Position) => ({ ref: { side, slot: 'x' }, position })

describe('chart layers', () => {
  it('puts each player in a layer, whichever side the play is for', () => {
    expect(layerOf(p('ours', 'LG'), 'offense')).toBe('offenseLine')
    expect(layerOf(p('ours', 'WR'), 'offense')).toBe('routes')
    expect(layerOf(p('theirs', 'DT'), 'offense')).toBe('defenseLine')
    expect(layerOf(p('theirs', 'CB'), 'offense')).toBe('restOfDefense')
    // A defense play: ours are the defense.
    expect(layerOf(p('ours', 'DE'), 'defense')).toBe('defenseLine')
    expect(layerOf(p('theirs', 'RB'), 'defense')).toBe('routes')
  })

  it('shows only routes, or only the defense', () => {
    const only = withPreset(ALL_LAYERS, ONLY_ROUTES)
    expect(showsMovement(p('ours', 'WR'), 'offense', only)).toBe(true)
    expect(showsMovement(p('ours', 'C'), 'offense', only)).toBe(false)
    expect(showsMovement(p('theirs', 'S'), 'offense', only)).toBe(false)
    const d = withPreset(ALL_LAYERS, ONLY_DEFENSE)
    expect(showsMovement(p('theirs', 'S'), 'offense', d)).toBe(true)
    expect(showsMovement(p('ours', 'WR'), 'offense', d)).toBe(false)
  })

  it('names the preset the layers match', () => {
    expect(presetName(ALL_LAYERS)).toBe('Everything')
    expect(presetName(withPreset(ALL_LAYERS, ONLY_ROUTES))).toBe('Only routes')
    expect(presetName({ ...ALL_LAYERS, routes: false })).toBeNull()
  })
})
