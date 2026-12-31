import { describe, expect, it } from 'vitest'
import { autoMark } from '../src/chart/autoMark'
import { playsToStart, readOutcomes, rememberOutcome } from '../src/chart/autoResume'

function memory() {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  }
}

const ids = (list: { id: string }[]) => list.map((c) => c.id)

describe('charting by itself when clips open', () => {
  const clips = [
    { id: 'a', playId: null },
    { id: 'b', playId: 'play-1' },
    { id: 'c', playId: null },
    { id: 'd', playId: null },
  ]

  it('starts every play not charted yet that has its video here', () => {
    expect(ids(playsToStart(clips, new Set(), (c) => c.id !== 'd'))).toEqual(['a', 'c'])
  })

  it('skips plays that stopped for a tap or were kicks, after a reload', () => {
    const store = memory()
    rememberOutcome(store, 'g1', 'a', { state: 'needs', message: 'No field.' })
    rememberOutcome(store, 'g1', 'c', { state: 'skipped', message: 'Kickoff.' })
    const back = readOutcomes(store, 'g1')
    expect(back.get('a')).toEqual({ state: 'needs', message: 'No field.' })
    expect(ids(playsToStart(clips, back, () => true))).toEqual(['d'])
    expect(readOutcomes(store, 'other').size).toBe(0)
  })

  it('runs a play again when the old list says tried but nothing was saved', () => {
    const store = memory()
    store.setItem('scheme-hq:auto-charted:g1', JSON.stringify(['a', 'c']))
    expect(ids(playsToStart(clips, readOutcomes(store, 'g1'), () => true))).toEqual(['a', 'c', 'd'])
  })

  it('works with no storage or a broken value', () => {
    expect(readOutcomes(null, 'g1').size).toBe(0)
    expect(() => rememberOutcome(null, 'g1', 'a', { state: 'needs', message: '' })).not.toThrow()
    expect(readOutcomes({ getItem: () => '{nope', setItem: () => {} }, 'g1').size).toBe(0)
  })
})

describe('the mark on each play', () => {
  it('shows what an earlier visit saved', () => {
    expect(autoMark(undefined, { snapConfidence: 0.9, kickGuess: null }, undefined)).toBe('charted')
    expect(autoMark(undefined, { snapConfidence: 0.2, kickGuess: null }, undefined)).toBe('check')
    expect(autoMark(undefined, undefined, { state: 'skipped', message: '' })).toBe('kick')
    expect(autoMark(undefined, undefined, undefined)).toBeNull()
  })

  it('keeps a saved chart marked when a new run fails or is stopped', () => {
    const saved = { snapConfidence: 0.9, kickGuess: null }
    expect(autoMark({ state: 'failed', message: 'x' }, saved, undefined)).toBe('charted')
    expect(autoMark({ state: 'queued' }, saved, undefined)).toBe('charted')
    expect(autoMark({ state: 'running', t: 0 }, saved, undefined)).toBe('busy')
  })
})
