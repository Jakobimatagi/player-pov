/**
 * Run the charted play: players move along their legs at the tracked timing, and the film clip
 * follows from the snap. "Watch in 3D" opens the play in the 3D viewer in a new tab, where any
 * player's helmet view can be picked, without saving it first.
 */
import { useEffect, useRef, useState } from 'react'
import { Box, Pause, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { stashDraft } from '../diagram/draftPreview'
import { compileChart } from '../editor/compileAdapter'
import { playLength } from '../editor/chartPlayback'
import type { ChartLayout, EditorState } from '../editor/state'

const SEEK_EVERY = 0.2

export function ChartPlayback({
  state,
  layout,
  snapSeconds,
  onSeek,
  onTime,
}: {
  state: Pick<EditorState, 'source' | 'look'>
  layout: ChartLayout
  /** The snap in the clip, seconds; the film follows the play from there when known. */
  snapSeconds: number | null
  onSeek?: (seconds: number) => void
  /** Seconds after the snap while running; null when stopped. */
  onTime: (t: number | null) => void
}) {
  const length = playLength(layout.players, state.source, state.look)
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [slow, setSlow] = useState(false)
  const [film, setFilm] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const raf = useRef<number | null>(null)
  const lastSeek = useRef(-1)
  const tRef = useRef(0)
  const setAt = (v: number) => {
    tRef.current = v
    setT(v)
  }

  const show = (v: number | null) => {
    onTime(v)
    if (v == null || !film || snapSeconds == null || onSeek == null) return
    if (Math.abs(v - lastSeek.current) >= SEEK_EVERY || v === 0) {
      lastSeek.current = v
      onSeek(snapSeconds + v)
    }
  }

  useEffect(() => {
    if (!playing) return
    let prev = performance.now()
    const tick = (now: number) => {
      const dt = ((now - prev) / 1000) * (slow ? 0.5 : 1)
      prev = now
      const next = Math.min(length, tRef.current + dt)
      tRef.current = next
      setT(next)
      show(next)
      if (next >= length) {
        setPlaying(false)
        return
      }
      raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => {
      if (raf.current != null) cancelAnimationFrame(raf.current)
    }
    // show reads the latest props; only play state should restart the loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, slow, length])

  function toggle() {
    if (playing) {
      setPlaying(false)
      return
    }
    if (t >= length) {
      setAt(0)
      lastSeek.current = -1
      show(0)
    }
    setPlaying(true)
  }

  function stop() {
    setPlaying(false)
    setAt(0)
    onTime(null)
  }

  function watch3d() {
    const chart = compileChart(state.source, state.look)
    if (chart.compiled == null) {
      setError(chart.issues[0]?.message ?? 'The play has a problem the 3D view can’t show yet.')
      return
    }
    const key = stashDraft({ source: state.source, look: state.look })
    if (key == null) {
      setError('This browser won’t keep a draft, so it can’t open the 3D view.')
      return
    }
    setError(null)
    // A new tab gets a copy of this tab's session storage, which holds the draft.
    window.open(`/watch/draft/${key}`, '_blank')
  }

  return (
    <div className="grid gap-1.5 rounded-lg border px-2.5 py-2" data-testid="chart-playback">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={toggle}
          aria-label={playing ? 'Pause' : 'Play'}
        >
          {playing ? <Pause /> : <Play />} {playing ? 'Pause' : 'Play'}
        </Button>
        <input
          type="range"
          className="min-w-32 flex-1"
          min={0}
          max={length}
          step={0.05}
          value={t}
          aria-label="Time after the snap"
          onChange={(e) => {
            const v = Number(e.target.value)
            setPlaying(false)
            setAt(v)
            show(v)
          }}
        />
        <span className="w-12 text-xs tabular-nums text-muted-foreground">{t.toFixed(1)} s</span>
        <Button size="sm" variant="ghost" onClick={stop} disabled={t === 0 && !playing}>
          Reset
        </Button>
        <label className="flex items-center gap-1 text-xs">
          <input type="checkbox" checked={slow} onChange={(e) => setSlow(e.target.checked)} />
          Half speed
        </label>
        {snapSeconds != null && onSeek ? (
          <label className="flex items-center gap-1 text-xs">
            <input type="checkbox" checked={film} onChange={(e) => setFilm(e.target.checked)} />
            Film follows
          </label>
        ) : null}
        <Button size="sm" variant="outline" onClick={watch3d}>
          <Box /> Watch in 3D
        </Button>
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  )
}
