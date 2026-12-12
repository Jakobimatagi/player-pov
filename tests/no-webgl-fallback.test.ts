import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import sampleJson from '../public/plays/trips-right-vs-cover2.json'
import { compilePlay } from '../src/play/compile'
import type { CompiledPlay, PlayFile } from '../src/play/types'
import { flatPlay, webglTips } from '../src/ui/flatPlay'

const sample = compilePlay(sampleJson as PlayFile)

/** A play with players lined up and no routes: one waypoint each. */
function blankPlay(name: string): CompiledPlay {
  return {
    meta: { ...sample.meta, name },
    count: 2,
    ids: ['qb', 'mike'],
    teams: ['offense', 'defense'],
    wpStart: new Uint16Array([0, 1, 2]),
    wpX: new Float32Array([50, 55]),
    wpY: new Float32Array([26, 26]),
  } as unknown as CompiledPlay
}

describe('2D fallback', () => {
  it('draws the play that was opened', () => {
    const flat = flatPlay(sample)
    expect(flat.name).toBe(sample.meta.name)
    expect(flat.players.map((player) => player.id)).toEqual([...sample.ids])
    expect(flat.hasRoutes).toBe(true)

    const blank = flatPlay(blankPlay('New play'))
    expect(blank.name).toBe('New play')
    expect(blank.players).toHaveLength(2)
    expect(blank.players[0]?.points).toEqual([{ x: 50, y: 26 }])
    expect(blank.hasRoutes).toBe(false)
  })

  it('no longer fetches the sample play for every fallback', () => {
    const source = readFileSync('src/ui/Diagram2D.tsx', 'utf8')
    expect(source).not.toContain('trips-right-vs-cover2')
    expect(source).toContain('This play has no routes yet.')
  })

  it('names the visitor’s own system in the fix-it tips', () => {
    const chromebook =
      'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    const windows =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    const mac =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7; rv:121.0) Gecko/20100101 Firefox/121.0'
    const iphone =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
    expect(webglTips(chromebook)).toEqual([
      'Turn on hardware acceleration in chrome://settings/system',
      'Update ChromeOS',
    ])
    expect(webglTips(windows)).toContain('Update Windows and your graphics driver')
    expect(webglTips(windows).join(' ')).not.toContain('ChromeOS')
    expect(webglTips(mac)).toEqual([
      'Turn on hardware acceleration in Firefox settings, under Performance',
      'Update macOS and your browser',
    ])
    expect(webglTips(iphone)).toEqual(['Update iOS and Safari'])
    expect(webglTips('')).toEqual([
      'Turn on hardware acceleration in your browser’s settings',
      'Update your browser and your device’s software',
    ])
  })
})
