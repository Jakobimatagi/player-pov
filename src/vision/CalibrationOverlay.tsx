/**
 * SVG layer over a clip's <video> for field calibration (issue #100). It shares the video's box
 * and `object-fit: contain`, so its viewBox is the video's own pixel grid: a tap lands in the same
 * pixels the homography is solved in, whatever size the player is drawn at.
 *
 * Tap empty video to place the active point; drag a placed point to nudge it. Once four points
 * are in, the projected field grid is drawn so the coach can see whether it sits on the paint.
 */
import { useMemo, useRef, type PointerEvent } from 'react'
import type { FieldConfig } from '../field/fieldConfig'
import { project, type Point } from './calibrate'
import type { Calibration, Solved } from './calibrationModel'
import { fieldGridSegments, fieldToImage, projectGrid, type GridKind } from './fieldGrid'

interface Props {
  frame: { width: number; height: number }
  cfg: FieldConfig
  calibration: Calibration
  solved: Solved
  showGrid: boolean
  onPlace: (id: string, image: Point) => void
  onSelect: (id: string) => void
  /** Pointer position in field yards, or null when it leaves the video or there's no fit. */
  onHover?: (field: Point | null) => void
}

const GRID_STYLE: Record<GridKind, { stroke: string; width: number }> = {
  sideline: { stroke: 'var(--gold)', width: 2.5 },
  'goal-line': { stroke: 'var(--gold)', width: 2.5 },
  'yard-line': { stroke: 'var(--info)', width: 1.75 },
  hash: { stroke: 'var(--info)', width: 1.5 },
}

export function CalibrationOverlay({
  frame,
  cfg,
  calibration,
  solved,
  showGrid,
  onPlace,
  onSelect,
  onHover,
}: Props) {
  const svgRef = useRef<SVGSVGElement>(null)
  const dragRef = useRef<string | null>(null)
  // Handles and strokes are sized in screen pixels, so scale by video px per screen px.
  const unit = Math.max(frame.width, frame.height) / 1000

  const segments = useMemo(() => fieldGridSegments(cfg), [cfg])
  const grid = useMemo(() => {
    if (!showGrid || solved.status !== 'ok') return []
    try {
      return projectGrid(segments, fieldToImage(solved.H, solved.anchor), frame)
    } catch {
      return []
    }
  }, [showGrid, solved, segments, frame])

  function toVideo(e: PointerEvent): Point | null {
    const svg = svgRef.current
    const ctm = svg?.getScreenCTM()
    if (!svg || !ctm) return null
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse())
    if (p.x < 0 || p.y < 0 || p.x > frame.width || p.y > frame.height) return null
    return { x: p.x, y: p.y }
  }

  function onBackgroundDown(e: PointerEvent<SVGSVGElement>) {
    if (e.button !== 0 || calibration.activeId == null) return
    const p = toVideo(e)
    if (!p) return
    onPlace(calibration.activeId, p)
  }

  function onHandleDown(e: PointerEvent<SVGGElement>, id: string) {
    e.stopPropagation()
    if (e.button !== 0) return
    onSelect(id)
    dragRef.current = id
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function onMove(e: PointerEvent<SVGElement>) {
    const p = toVideo(e)
    if (dragRef.current && p) onPlace(dragRef.current, p)
    if (onHover) onHover(p && solved.status === 'ok' ? project(solved.H, p) : null)
  }

  function onUp() {
    dragRef.current = null
  }

  return (
    <svg
      ref={svgRef}
      data-testid="calibration-overlay"
      className="absolute inset-0 h-full w-full touch-none select-none"
      viewBox={`0 0 ${frame.width} ${frame.height}`}
      preserveAspectRatio="xMidYMid meet"
      style={{ cursor: calibration.activeId ? 'crosshair' : 'default' }}
      onPointerDown={onBackgroundDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onPointerLeave={() => onHover?.(null)}
    >
      <g fill="none" strokeLinecap="round" strokeLinejoin="round" opacity={0.85}>
        {grid.map((line, i) => (
          <polyline
            key={i}
            data-kind={line.kind}
            points={line.points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
            stroke={GRID_STYLE[line.kind].stroke}
            strokeWidth={GRID_STYLE[line.kind].width * unit}
          />
        ))}
      </g>
      {calibration.points.map((point, index) => {
        if (!point.image) return null
        const active = point.id === calibration.activeId
        const r = (active ? 9 : 7) * unit
        return (
          <g
            key={point.id}
            data-testid={`calibration-point-${point.id}`}
            transform={`translate(${point.image.x} ${point.image.y})`}
            style={{ cursor: 'grab' }}
            onPointerDown={(e) => onHandleDown(e, point.id)}
          >
            {/* Wide invisible target so the handle is easy to grab on a trackpad or tablet. */}
            <circle r={r * 2.4} fill="transparent" />
            <circle r={r} fill="none" stroke="var(--shadow)" strokeWidth={4 * unit} opacity={0.6} />
            <circle
              r={r}
              fill="none"
              stroke={active ? 'var(--primary)' : 'var(--chalk)'}
              strokeWidth={2 * unit}
            />
            <line x1={-r * 0.45} x2={r * 0.45} stroke="var(--chalk)" strokeWidth={1.25 * unit} />
            <line y1={-r * 0.45} y2={r * 0.45} stroke="var(--chalk)" strokeWidth={1.25 * unit} />
            <text
              x={r * 1.3}
              y={-r * 1.1}
              fontSize={14 * unit}
              fontWeight={700}
              fill="var(--chalk)"
              stroke="var(--shadow)"
              strokeWidth={3 * unit}
              paintOrder="stroke"
            >
              {index + 1}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
