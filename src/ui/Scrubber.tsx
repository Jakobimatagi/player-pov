import { useEffect, useState } from 'react'
import { cameraState } from '../camera/cameraState'
import { beginWarmup, qualityState, setQualityFrozen } from '../gfx/quality'
import {
  clockState,
  openPlayClock,
  pauseKeepingPlace,
  replayClock,
  seekClock,
  spaceClock,
} from '../playback/clockState'
import { PLAYBACK_RATES, stepRate } from '../playback/rates'

export function Scrubber({
  playKey,
  duration,
  startT = 0,
  onFrameloop,
}: {
  /** Which play is open. A new one starts paused at its first waypoint. */
  playKey: string
  duration: number
  startT?: number
  onFrameloop: (mode: 'always' | 'demand' | 'never') => void
}) {
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState(1)

  useEffect(() => {
    // The 100 ms poll below shows the new time and state.
    openPlayClock(playKey, startT, duration)
  }, [playKey, duration, startT])

  useEffect(() => {
    const id = window.setInterval(() => {
      setT(clockState.tRef.current)
      setPlaying(clockState.playingRef.current)
      // A controller can change the speed too.
      setRate(clockState.rateRef.current)
      const hidden = document.hidden
      if (hidden) onFrameloop('never')
      else if (clockState.playingRef.current || cameraState.movingRef.current) onFrameloop('always')
      else onFrameloop('demand')
    }, 100)
    return () => window.clearInterval(id)
  }, [onFrameloop])

  useEffect(() => {
    const onHide = () => {
      if (document.hidden) {
        pauseKeepingPlace()
        setQualityFrozen(qualityState, true)
      } else {
        setQualityFrozen(qualityState, false)
        beginWarmup(qualityState, performance.now())
      }
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      )
        return
      if (event.key === '[' || event.key === ']') {
        if (event.ctrlKey || event.metaKey || event.altKey) return
        const next = stepRate(clockState.rateRef.current, event.key === ']' ? 1 : -1)
        clockState.rateRef.current = next
        setRate(next)
      } else if (event.code === 'Space') {
        event.preventDefault()
        spaceClock()
      } else if (event.key === ',') {
        seekClock(clockState.tRef.current - 0.1)
      } else if (event.key === '.') {
        seekClock(clockState.tRef.current + 0.1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const atEnd = !playing && t >= duration - 1e-3 && duration > 0

  return (
    <div className="scrubber" data-testid="scrubber" data-rate={rate}>
      <button
        type="button"
        className="btn"
        onClick={() => {
          clockState.playingRef.current = !clockState.playingRef.current
          clockState.invalidateRef.current()
        }}
      >
        {playing ? 'Pause' : 'Play'}
      </button>
      <input
        type="range"
        min={startT}
        max={duration}
        step={0.01}
        value={t}
        aria-label="Play time"
        onChange={(event) => seekClock(Number(event.target.value))}
      />
      <span className="clock-readout" data-testid="clock-readout">
        {t.toFixed(2)} / {duration.toFixed(2)}
      </span>
      <span className="rate-chips" data-testid="rate-chips">
        {PLAYBACK_RATES.map((value) => (
          <button
            key={value}
            type="button"
            className={value === rate ? 'btn primary' : 'btn'}
            aria-pressed={value === rate}
            data-testid={`rate-${value}`}
            onClick={() => {
              clockState.rateRef.current = value
              setRate(value)
            }}
          >
            {value}×
          </button>
        ))}
      </span>
      {atEnd && (
        <button type="button" className="btn primary" onClick={() => replayClock()}>
          Replay
        </button>
      )}
    </div>
  )
}
