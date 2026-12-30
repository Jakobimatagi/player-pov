import { describe, expect, it } from 'vitest'
import { markTried, playsToStart, triedClips } from '../src/chart/autoResume'

function memory() {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  }
}

describe('charting by itself when clips open', () => {
  const clips = [
    { id: 'a', playId: null },
    { id: 'b', playId: 'play-1' },
    { id: 'c', playId: null },
    { id: 'd', playId: null },
  ]

  it('starts every play not charted yet that has its video here', () => {
    expect(playsToStart(clips, new Set(), (c) => c.id !== 'd').map((c) => c.id)).toEqual(['a', 'c'])
  })

  it('picks up where it stopped after the page was closed', () => {
    const store = memory()
    markTried(store, 'g1', 'a')
    markTried(store, 'g1', 'a')
    expect([...triedClips(store, 'g1')]).toEqual(['a'])
    expect(playsToStart(clips, triedClips(store, 'g1'), () => true).map((c) => c.id)).toEqual([
      'c',
      'd',
    ])
    expect(triedClips(store, 'other').size).toBe(0)
  })

  it('works with no storage', () => {
    expect(triedClips(null, 'g1').size).toBe(0)
    expect(() => markTried(null, 'g1', 'a')).not.toThrow()
  })
})
