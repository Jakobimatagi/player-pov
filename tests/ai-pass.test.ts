import { describe, expect, it } from 'vitest'
import {
  AI_SCHEMA_VERSION,
  AiRequestSchema,
  fakeReader,
  parseAiResponse,
  requestMeta,
  type AiRequest,
} from '../src/film/aiPass'
import { findingsFrom } from '../src/film/playPacket'

const request: AiRequest = {
  playId: 'clip-1',
  schemaVersion: AI_SCHEMA_VERSION,
  packet: { images: [], missing: [-1], findings: findingsFrom({ status: 'charted', snapT: 2 }) },
}
const answer = {
  isSnapFrame: true,
  kick: 'none' as const,
  playType: 'pass' as const,
  confidence: 0.9,
  reason: 'QB drops.',
}

describe('AI contract', () => {
  it('describes a request as data', () => {
    expect(AiRequestSchema.parse(requestMeta(request)).playId).toBe('clip-1')
  })

  it('rejects an answer outside the contract', () => {
    expect(() => parseAiResponse({ ...answer, playType: 'screen' })).toThrow()
    expect(() => parseAiResponse({ ...answer, confidence: 1.4 })).toThrow()
    expect(() => parseAiResponse({ ...answer, formation: 'Gun' })).not.toThrow()
    expect(parseAiResponse(answer)).toEqual(answer)
  })

  it('has a fake reader that answers, fails and stops', async () => {
    const r = fakeReader(answer)
    await expect(r.read(request, new AbortController().signal)).resolves.toEqual(answer)
    expect(r.calls).toHaveLength(1)
    await expect(
      fakeReader(answer, { fail: 'down' }).read(request, new AbortController().signal),
    ).rejects.toThrow('down')
    const c = new AbortController()
    const slow = fakeReader(answer, { delayMs: 1000 }).read(request, c.signal)
    c.abort()
    await expect(slow).rejects.toThrow(/Abort/)
  })
})
