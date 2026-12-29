/**
 * Keeps a phone or tablet screen on while a controller is in use. Nobody touches the glass
 * then, so the device would dim in the middle of a play. It lets go after a quiet spell.
 */

const QUIET = 90

let lock: WakeLockSentinel | null = null
let asking = false
let lastUse = -Infinity

export function keepAwake(used: boolean, now: number): void {
  if (used) lastUse = now
  if (now - lastUse > QUIET) {
    letSleep()
    return
  }
  // The browser drops the lock when the page is hidden, so ask again on the next use.
  if (!used || asking || (lock != null && !lock.released)) return
  if (!('wakeLock' in navigator)) return
  asking = true
  navigator.wakeLock.request('screen').then(
    (got) => {
      lock = got
      asking = false
    },
    () => {
      // Low battery, or the browser said no. Ask again only after a quiet spell.
      lastUse = -Infinity
      window.setTimeout(() => {
        asking = false
      }, 60_000)
    },
  )
}

export function letSleep(): void {
  const held = lock
  lock = null
  if (held != null && !held.released) held.release().catch(() => undefined)
}
