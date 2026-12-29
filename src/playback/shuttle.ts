import { clockAtEnd, clockState } from './clockState'

/** Rewind goes from a crawl to this, and fast forward tops out at it. */
export const SHUTTLE_MAX = 4

/**
 * Play seconds a second for the two triggers. A light pull on the left one creeps back, for
 * finding a frame; the right one is always quicker than normal speed. Rewind wins a tie.
 */
export function shuttleRate(lt: number, rt: number): number {
  if (lt > 0) return -(0.5 + (SHUTTLE_MAX - 0.5) * lt * lt)
  if (rt > 0) return 1.5 + (SHUTTLE_MAX - 1.5) * rt * rt
  return 0
}

let resume = false

/**
 * Hold and let go of a trigger. A play that was running, or had run out, plays on from where
 * the rewind stopped. A paused play stays paused there.
 */
export function shuttleClock(rate: number): void {
  const before = clockState.shuttleRef.current
  if (rate === before) return
  if (before === 0) resume = clockState.playingRef.current || (rate < 0 && clockAtEnd())
  clockState.shuttleRef.current = rate
  if (rate === 0) {
    const left = clockState.durationRef.current - clockState.tRef.current
    clockState.playingRef.current = resume && left > 1e-3
  }
  clockState.invalidateRef.current()
}
