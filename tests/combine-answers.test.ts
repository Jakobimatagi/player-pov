import { describe, expect, it } from 'vitest'
import { combineAnswers, familyOf, type CodeAnswer } from '../src/film/combineAnswers'
import type { AiResponse } from '../src/film/aiPass'

const pass: CodeAnswer = { status: 'charted', playType: 'dropback pass', skippedAs: null }
const ai = (o: Partial<AiResponse> = {}): AiResponse => ({
  isSnapFrame: true,
  kick: 'none',
  playType: 'pass',
  confidence: 0.9,
  reason: 'QB drops back.',
  ...o,
})

describe('combineAnswers', () => {
  it('reads run or pass from the code labels', () => {
    expect(familyOf('inside run left')).toBe('run')
    expect(familyOf('screen')).toBe('pass')
    expect(familyOf('play action')).toBe('pass')
    expect(familyOf(null)).toBeNull()
  })

  it('uses the answer when code and AI agree', () => {
    const c = combineAnswers({ code: pass, ai: ai(), corrections: [] })
    expect(c.playType).toBe('dropback pass')
    expect(c.playTypeSource).toBe('code and AI')
    expect(c.review).toEqual([])
    expect(c.chart).toBe(true)
  })

  it('keeps the code and flags a disagreement', () => {
    const c = combineAnswers({ code: pass, ai: ai({ playType: 'run' }), corrections: [] })
    expect(c.playType).toBe('dropback pass')
    expect(c.playTypeSource).toBe('code')
    expect(c.review.map((r) => r.what)).toEqual(['play type'])
  })

  it('flags an unsure or low-confidence AI', () => {
    expect(
      combineAnswers({ code: pass, ai: ai({ playType: 'unsure' }), corrections: [] }).review,
    ).toHaveLength(1)
    const low = combineAnswers({ code: pass, ai: ai({ confidence: 0.5 }), corrections: [] })
    expect(low.playTypeSource).toBe('code')
    expect(low.review[0]?.what).toBe('play type')
  })

  it('lets the coach win', () => {
    const c = combineAnswers({
      code: pass,
      ai: ai({ playType: 'run' }),
      corrections: [{ field: 'playType', auto: 'dropback pass', coach: 'inside run right' }],
    })
    expect(c.playType).toBe('inside run right')
    expect(c.playTypeSource).toBe('coach')
    expect(c.family).toBe('run')
  })

  it('flags a wrong snap frame', () => {
    const c = combineAnswers({ code: pass, ai: ai({ isSnapFrame: false }), corrections: [] })
    expect(c.review.map((r) => r.what)).toContain('snap')
  })

  it('does not chart a skipped kick the AI disputes, but flags it', () => {
    const kick: CodeAnswer = { status: 'skipped', playType: null, skippedAs: 'kickoff' }
    const c = combineAnswers({ code: kick, ai: ai(), corrections: [] })
    expect(c.kick).toBe('kickoff')
    expect(c.chart).toBe(false)
    expect(c.review.map((r) => r.what)).toContain('kick')
    const fixed = combineAnswers({
      code: kick,
      ai: ai(),
      corrections: [{ field: 'kick', auto: 'kickoff', coach: 'none' }],
    })
    expect(fixed.kick).toBe('none')
    expect(fixed.chart).toBe(true)
  })

  it('works with no AI at all', () => {
    const c = combineAnswers({ code: pass, ai: null, corrections: [] })
    expect(c.playTypeSource).toBe('code')
    expect(c.review).toEqual([])
  })
})

describe('stored AI answers', () => {
  it('loads rows saved before and after the ai field', async () => {
    const { readClipTracks, clipTracksJson } = await import('../src/data/clipTracks')
    const H = [1, 0, 0, 0, 1, 0, 0, 0, 1]
    const base = {
      chart: null,
      steps: { snap: 'film' as const },
      notes: [],
      oursOn: null,
      corrections: [],
    }
    const old = readClipTracks({
      clip_id: 'c1',
      homography: H,
      tracks: clipTracksJson({ angle: 'Wide', snap: null, auto: base }, null),
      updated_at: '2026-12-22T00:00:00Z',
    })
    expect(old?.chart?.auto?.ai).toBeUndefined()
    const withAi = readClipTracks({
      clip_id: 'c1',
      homography: H,
      tracks: clipTracksJson(
        {
          angle: 'Wide',
          snap: null,
          auto: { ...base, ai: { model: 'test', at: '2026-12-23T00:00:00Z', response: ai() } },
        },
        null,
      ),
      updated_at: '2026-12-23T00:00:00Z',
    })
    expect(withAi?.chart?.auto?.ai?.response.playType).toBe('pass')
  })
})
