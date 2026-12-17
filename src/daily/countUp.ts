import { useEffect, useRef, useState } from 'react'
import { play, reducedMotion } from './fx'

/**
 * Counts from 0 up to the target over `ms`, after `delay`. With reduced motion, or a target
 * of 0, it shows the target straight away.
 */
export function useCountUp(target: number, ms = 800, delay = 0, ticks = false): number {
  const [value, setValue] = useState(() => (reducedMotion() || target <= 0 ? target : 0))
  const last = useRef(0)
  const instant = reducedMotion() || target <= 0
  useEffect(() => {
    if (instant) return
    let frame = 0
    const start = performance.now() + delay
    const step = (now: number) => {
      const u = Math.min(1, Math.max(0, (now - start) / ms))
      const eased = 1 - (1 - u) ** 3
      const next = target * eased
      setValue(next)
      if (ticks && Math.floor(next / Math.max(1, target / 12)) !== last.current) {
        last.current = Math.floor(next / Math.max(1, target / 12))
        if (u > 0 && u < 1) play('tick')
      }
      if (u < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [instant, target, ms, delay, ticks])
  const shown = instant ? target : value
  return Number.isInteger(target) ? Math.round(shown) : shown
}
