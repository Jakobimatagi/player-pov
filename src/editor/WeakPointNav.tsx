import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { isLegRef, type EditorState } from './state'
import { nextWeakPoint, WEAK_BELOW, weakPoints, type WeakPoint } from './confidence'

export interface WeakPointNavProps {
  state: Pick<EditorState, 'source' | 'look' | 'confidence' | 'selection'>
  weakBelow?: number
  /** Clip time now, so "next" starts from where the coach is watching. */
  clipTime?: number
  /**
   * Go to a weak point. The chart page selects it (`{ type: 'select', target: point.ref }`) and
   * seeks the clip (`video.currentTime = point.t`).
   */
  onJump: (point: WeakPoint) => void
}

/** "3 waypoints to check · Next weak point". Renders nothing for a hand-drawn play. */
export function WeakPointNav({
  state,
  weakBelow = WEAK_BELOW,
  clipTime,
  onJump,
}: WeakPointNavProps) {
  const points = useMemo(() => weakPoints(state, weakBelow), [state, weakBelow])
  if (state.confidence == null) return null
  const sel = state.selection
  const next = nextWeakPoint(
    points,
    isLegRef(sel) ? { ref: sel, ...(clipTime != null ? { t: clipTime } : {}) } : null,
  )
  const lost = points.filter((p) => p.lost).length
  return (
    <div className="flex items-center gap-2 text-sm" data-testid="weak-point-nav">
      <span className="text-muted-foreground" aria-live="polite">
        {points.length === 0
          ? 'All tracked waypoints checked'
          : `${points.length} ${points.length === 1 ? 'waypoint' : 'waypoints'} to check${lost > 0 ? ` (${lost} lost)` : ''}`}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={next == null}
        onClick={() => {
          if (next != null) onJump(next)
        }}
      >
        Next weak point
      </Button>
    </div>
  )
}
