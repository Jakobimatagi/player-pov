/**
 * Field points drawn over a clip through its calibration: the ball at the snap, the 22 seed
 * dots the coach drags onto their players (#102), and tracked players at the playhead. Shares the
 * video's box and pixel grid like `CalibrationOverlay`, so a dot sits on the player it means.
 *
 * Markers are in field yards; the overlay projects them with the inverse homography. A tap on
 * empty picture reports the field point under it; a drag moves a marker and reports field yards.
 */
import { useMemo, useRef, type PointerEvent } from 'react'
import { project, projectW, type Mat3, type Point } from './calibrate'
import { fieldGridSegments, fieldToImage, projectGrid } from './fieldGrid'
import type { FieldConfig } from '../field/fieldConfig'

export type MarkerTone = 'offense' | 'defense' | 'ball'

export interface FieldMarker {
  id: string
  at: Point
  label: string
  tone: MarkerTone
  /** Drawn dashed: a player the tracker lost here. */
  faint?: boolean
}

interface Props {
  frame: { width: number; height: number }
  /** Image → field. */
  H: Mat3
  /** A field point known to be in view, to orient the inverse (see `fieldToImage`). */
  anchor: Point
  markers: readonly FieldMarker[]
  /** Faint field grid under the markers, so the coach can see the calibration still fits. */
  grid?: FieldConfig
  /** Paths drawn under the markers (where each player has been), in yards. */
  trails?: readonly { id: string; tone: MarkerTone; points: readonly Point[] }[]
  draggable?: boolean
  onMove?: (id: string, at: Point) => void
  onTap?: (at: Point) => void
  cursor?: 'crosshair' | 'default'
}

const TONE: Record<MarkerTone, string> = {
  offense: 'var(--primary)',
  defense: 'var(--info)',
  ball: 'var(--gold)',
}

export function FieldMarkersOverlay({
  frame,
  H,
  anchor,
  markers,
  grid,
  trails = [],
  draggable = false,
  onMove,
  onTap,
  cursor = 'default',
}: Props) {
  const svgRef = useRef<SVGSVGElement>(null)
  const dragRef = useRef<string | null>(null)
  const unit = Math.max(frame.width, frame.height) / 1000
  const toImage = useMemo(() => {
    try {
      return fieldToImage(H, anchor)
    } catch {
      return null
    }
  }, [H, anchor])
  const lines = useMemo(
    () => (grid && toImage ? projectGrid(fieldGridSegments(grid), toImage, frame) : []),
    [grid, toImage, frame],
  )

  function toVideo(e: PointerEvent): Point | null {
    const ctm = svgRef.current?.getScreenCTM()
    if (!ctm) return null
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse())
    if (p.x < 0 || p.y < 0 || p.x > frame.width || p.y > frame.height) return null
    return { x: p.x, y: p.y }
  }

  if (toImage == null) return null

  return (
    <svg
      ref={svgRef}
      data-testid="field-markers"
      className="absolute inset-0 h-full w-full touch-none select-none"
      viewBox={`0 0 ${frame.width} ${frame.height}`}
      preserveAspectRatio="xMidYMid meet"
      style={{ cursor }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !onTap) return
        const p = toVideo(e)
        if (p) onTap(project(H, p))
      }}
      onPointerMove={(e) => {
        const id = dragRef.current
        const p = id ? toVideo(e) : null
        if (id && p) onMove?.(id, project(H, p))
      }}
      onPointerUp={() => {
        dragRef.current = null
      }}
      onPointerCancel={() => {
        dragRef.current = null
      }}
    >
      <g fill="none" stroke="var(--chalk)" strokeWidth={unit} opacity={0.35}>
        {lines.map((line, i) => (
          <polyline
            key={i}
            points={line.points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
          />
        ))}
      </g>
      <g fill="none" strokeLinecap="round" strokeLinejoin="round" opacity={0.85}>
        {trails.map((t) => {
          const pts = t.points
            .map((p) => projectW(toImage, p))
            .filter((q) => q.w > 0 && Number.isFinite(q.x) && Number.isFinite(q.y))
          if (pts.length < 2) return null
          return (
            <polyline
              key={t.id}
              points={pts.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ')}
              stroke={TONE[t.tone]}
              strokeWidth={2 * unit}
            />
          )
        })}
      </g>
      {markers.map((m) => {
        const q = projectW(toImage, m.at)
        if (!(q.w > 0) || !Number.isFinite(q.x) || !Number.isFinite(q.y)) return null
        const r = (m.tone === 'ball' ? 6 : 8) * unit
        return (
          <g
            key={m.id}
            data-testid={`marker-${m.id}`}
            transform={`translate(${q.x.toFixed(1)} ${q.y.toFixed(1)})`}
            style={{ cursor: draggable ? 'grab' : undefined }}
            onPointerDown={(e) => {
              if (!draggable || e.button !== 0) return
              e.stopPropagation()
              dragRef.current = m.id
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
          >
            {draggable ? <circle r={r * 2.2} fill="transparent" /> : null}
            <circle
              r={r}
              fill="none"
              stroke="var(--shadow)"
              strokeWidth={4 * unit}
              opacity={0.55}
            />
            <circle
              r={r}
              fill="none"
              stroke={TONE[m.tone]}
              strokeWidth={2.25 * unit}
              strokeDasharray={m.faint ? `${3 * unit} ${2.5 * unit}` : undefined}
            />
            {m.label ? (
              <text
                y={-r * 1.45}
                textAnchor="middle"
                fontSize={11 * unit}
                fontWeight={700}
                fill="var(--chalk)"
                stroke="var(--shadow)"
                strokeWidth={3 * unit}
                paintOrder="stroke"
              >
                {m.label}
              </text>
            ) : null}
          </g>
        )
      })}
    </svg>
  )
}
