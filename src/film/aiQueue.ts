/**
 * Runs a model's second looks a few at a time, each with a time limit, under one abort signal.
 * A job that fails, times out or is stopped settles as an error and never throws, so the code's
 * own chart is never lost because of it. Pure apart from timers.
 */

export const AI_CONCURRENCY = 3
export const AI_TIMEOUT_MS = 60_000

export type JobResult<T> =
  { ok: true; value: T } | { ok: false; error: string; reason: 'failed' | 'timeout' | 'stopped' }

export interface AiQueue {
  add<T>(job: (signal: AbortSignal) => Promise<T>): Promise<JobResult<T>>
  /** Resolves once every job added so far has settled. */
  idle(): Promise<void>
  /** Jobs running now. */
  readonly active: number
}

export function aiQueue({
  signal,
  limit = AI_CONCURRENCY,
  timeoutMs = AI_TIMEOUT_MS,
}: {
  signal: AbortSignal
  limit?: number
  timeoutMs?: number
}): AiQueue {
  let active = 0
  const waiting: Array<() => void> = []
  const pending = new Set<Promise<unknown>>()

  async function slot(): Promise<void> {
    if (active < limit) {
      active++
      return
    }
    await new Promise<void>((resolve) => waiting.push(resolve))
    active++
  }
  function release() {
    active--
    waiting.shift()?.()
  }

  async function run<T>(job: (signal: AbortSignal) => Promise<T>): Promise<JobResult<T>> {
    await slot()
    try {
      if (signal.aborted) return { ok: false, error: 'Stopped.', reason: 'stopped' }
      const own = new AbortController()
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        own.abort()
      }, timeoutMs)
      const onStop = () => own.abort()
      signal.addEventListener('abort', onStop)
      try {
        const stopped = new Promise<never>((_, reject) =>
          own.signal.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          ),
        )
        const value = await Promise.race([job(own.signal), stopped])
        return { ok: true, value }
      } catch (err) {
        if (timedOut) return { ok: false, error: 'The AI took too long.', reason: 'timeout' }
        if (signal.aborted) return { ok: false, error: 'Stopped.', reason: 'stopped' }
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'The AI read failed.',
          reason: 'failed',
        }
      } finally {
        clearTimeout(timer)
        signal.removeEventListener('abort', onStop)
      }
    } finally {
      release()
    }
  }

  return {
    add(job) {
      const p = run(job)
      pending.add(p)
      void p.finally(() => pending.delete(p))
      return p
    },
    async idle() {
      while (pending.size > 0) await Promise.allSettled([...pending])
    },
    get active() {
      return active
    },
  }
}
