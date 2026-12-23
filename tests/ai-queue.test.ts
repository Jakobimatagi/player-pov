import { describe, expect, it } from 'vitest'
import { aiQueue } from '../src/film/aiQueue'

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(t)
      reject(new DOMException('Aborted', 'AbortError'))
    })
  })

describe('aiQueue', () => {
  it('runs at most three at a time', async () => {
    const q = aiQueue({ signal: new AbortController().signal })
    let now = 0
    let most = 0
    const jobs = Array.from({ length: 7 }, (_, i) =>
      q.add(async (s) => {
        now++
        most = Math.max(most, now)
        await wait(10, s)
        now--
        return i
      }),
    )
    const out = await Promise.all(jobs)
    expect(most).toBe(3)
    expect(out.map((r) => (r.ok ? r.value : null))).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('turns failures and timeouts into results, never throws', async () => {
    const q = aiQueue({ signal: new AbortController().signal, timeoutMs: 20 })
    const failed = await q.add(async () => {
      throw new Error('down')
    })
    expect(failed).toEqual({ ok: false, error: 'down', reason: 'failed' })
    const slow = await q.add(() => new Promise(() => {}))
    expect(slow.ok).toBe(false)
    expect(!slow.ok && slow.reason).toBe('timeout')
  })

  it('stops with the abort signal', async () => {
    const c = new AbortController()
    const q = aiQueue({ signal: c.signal, limit: 1 })
    const first = q.add((s) => wait(1000, s))
    const second = q.add((s) => wait(1000, s))
    c.abort()
    const [a, b] = await Promise.all([first, second])
    expect(!a.ok && a.reason).toBe('stopped')
    expect(!b.ok && b.reason).toBe('stopped')
    await q.idle()
    expect(q.active).toBe(0)
  })
})
