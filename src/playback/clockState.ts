/**
 * Mutable playback clock. UI reads it on a throttle; the frame loop writes it.
 * Context loss and tab-hide pause through these refs so `t` is never dropped.
 */
export const clockState = {
  tRef: { current: 0 },
  playingRef: { current: false },
  /** Remembered across a context loss or a hidden tab. v1 stays paused on return. */
  wasPlayingRef: { current: false },
  rateRef: { current: 1 },
  /** Held fast forward (above 0) or rewind (below 0), in play seconds a second. 0 is off. */
  shuttleRef: { current: 0 },
  durationRef: { current: 0 },
  /** Earliest waypoint time. Pre-snap plays start below 0. */
  startRef: { current: 0 },
  /** Set by the canvas so a scrub outside the frame loop can redraw. */
  invalidateRef: { current: (): void => undefined },
  /** `?perf=1` replays the sample instead of stopping at the end. */
  loopRef: { current: false },
  /** Play the clock last opened. A different play starts over, paused. */
  playKeyRef: { current: '' },
}

const MAX_DT = 0.1

/** Advance play time. dt is seconds of wall clock. Stops at duration. Hidden time is not passed in. */
export function advanceClock(dt: number): void {
  const shuttle = clockState.shuttleRef.current
  if (shuttle !== 0) {
    // A held trigger moves the play whether it is paused or not, and never past its ends.
    const wall = Math.min(Math.max(dt, 0), MAX_DT)
    clockState.tRef.current = Math.min(
      clockState.durationRef.current,
      Math.max(clockState.startRef.current, clockState.tRef.current + wall * shuttle),
    )
    return
  }
  if (!clockState.playingRef.current) return
  const step = Math.min(Math.max(dt, 0), MAX_DT) * clockState.rateRef.current
  let next = clockState.tRef.current + step
  if (next >= clockState.durationRef.current) {
    if (clockState.loopRef.current) next = 0
    else {
      next = clockState.durationRef.current
      clockState.playingRef.current = false
    }
  }
  clockState.tRef.current = next
}

export function seekClock(t: number): void {
  const startT = clockState.startRef.current
  const duration = clockState.durationRef.current
  const clamped = Math.min(duration, Math.max(startT, t))
  clockState.tRef.current = clamped
  clockState.invalidateRef.current()
}

export function replayClock(): void {
  clockState.tRef.current = clockState.startRef.current
  clockState.playingRef.current = true
  clockState.invalidateRef.current()
}

/** The play has run out and stopped. */
export function clockAtEnd(): boolean {
  const duration = clockState.durationRef.current
  return (
    !clockState.playingRef.current && duration > 0 && clockState.tRef.current >= duration - 1e-3
  )
}

/** Space toggles play. At the stopped end it replays from the first waypoint. */
export function spaceClock(): void {
  if (clockAtEnd()) {
    replayClock()
    return
  }
  clockState.playingRef.current = !clockState.playingRef.current
  clockState.invalidateRef.current()
}

export function earliestWaypoint(times: ArrayLike<number>): number {
  let min = Infinity
  for (let i = 0; i < times.length; i += 1) {
    const t = times[i] ?? 0
    if (t < min) min = t
  }
  return Number.isFinite(min) ? min : 0
}

export function pauseKeepingPlace(): void {
  clockState.wasPlayingRef.current = clockState.playingRef.current
  clockState.playingRef.current = false
}

/**
 * Open a play on the clock. A play the clock has not seen starts paused at its first
 * waypoint, whatever the last play was doing. The same play (a remount after a hidden tab
 * or a lost context) keeps its place.
 */
export function openPlayClock(key: string, startT: number, duration: number): void {
  clockState.durationRef.current = duration
  clockState.startRef.current = startT
  clockState.shuttleRef.current = 0
  if (clockState.playKeyRef.current !== key) {
    clockState.playKeyRef.current = key
    clockState.tRef.current = startT
    clockState.playingRef.current = false
    clockState.wasPlayingRef.current = false
    clockState.invalidateRef.current()
    return
  }
  if (clockState.tRef.current < startT) clockState.tRef.current = startT
  if (clockState.tRef.current > duration) clockState.tRef.current = duration
}
