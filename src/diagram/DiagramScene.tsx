import type Konva from 'konva'
import { memo } from 'react'
import {
  Circle,
  Group,
  Layer,
  Line,
  Rect,
  RegularPolygon,
  Shape,
  Stage,
  Text,
  Wedge,
} from 'react-konva'
import { COLOR_HEX, lineHex, onHex } from './colors'
import { fieldView, fromStage, lineShape, LOS_Y, stagePlacement, tokenRadius } from './geometry'
import { DEFAULT_PALETTE, type ScenePalette } from '../theme/palette'
import type { Diagram, DLine, DNote, DPlayer, FieldPreset, LineType, Pt } from './types'

/** Stable default so a scene drawn without a selection can skip re-rendering. */
const NO_IDS: readonly string[] = []

export interface Ghost {
  from: Pt
  to: Pt
  type: LineType
  color: DLine['color']
}

export interface DiagramSceneProps {
  diagram: Diagram
  width: number
  height: number
  preset?: FieldPreset | null
  /** Colours from the app theme. Defaults to the dark theme. */
  palette?: ScenePalette
  /** View only: mirror left and right, and zoom about the line of scrimmage. */
  flip?: boolean
  zoom?: number
  /** False for thumbnails: the same scene, drawn at any size, with no events. */
  interactive?: boolean
  selection?: readonly string[]
  /** The line being dragged out right now, in 0..1. */
  ghost?: Ghost | null
  /** Area-select rectangle corners, or lasso points, in 0..1. */
  marquee?: { a: Pt; b: Pt } | null
  lasso?: readonly Pt[] | null
  /** Ids hidden while an editor input sits over them. */
  hidden?: string | null
  onStagePoint?: (phase: 'down' | 'move' | 'up', at: Pt, event: PointerEvent | MouseEvent) => void
  onItemDown?: (id: string, at: Pt, event: PointerEvent | MouseEvent) => void
  onItemDouble?: (id: string) => void
}

function Token({
  player,
  w,
  h,
  selected,
  hidden,
  palette,
}: {
  player: DPlayer
  w: number
  h: number
  selected: boolean
  hidden: boolean
  palette: ScenePalette
}) {
  const r = tokenRadius(w)
  const x = player.x * w
  const y = player.y * h
  const fill = COLOR_HEX[player.color]
  const stroke = palette.stroke
  const split = player.fillStyle === 'split'
  const label = player.label
  if (player.shape === 'text') {
    // One line, as wide as its text: a label like "BLITZ" must not wrap inside the token.
    const text = label ?? 'Ab'
    const size = Math.max(8, r * 1.5)
    const boxW = Math.max(r * 3, text.length * size * 0.72)
    return (
      <Group id={player.id} x={x} y={y} opacity={hidden ? 0 : 1}>
        <Text
          text={text}
          fontSize={size}
          fontStyle="bold"
          fill={palette.text}
          offsetX={boxW / 2}
          offsetY={size * 0.55}
          width={boxW}
          wrap="none"
          align="center"
        />
        {selected ? (
          <Rect
            x={-boxW / 2 - 4}
            y={-size * 0.55 - 4}
            width={boxW + 8}
            height={size * 1.1 + 8}
            stroke={palette.select}
            strokeWidth={2}
            cornerRadius={4}
          />
        ) : null}
      </Group>
    )
  }
  const body =
    player.shape === 'triangle' ? (
      <RegularPolygon
        sides={3}
        radius={r * 1.2}
        y={r * 0.15}
        fill={fill}
        stroke={stroke}
        strokeWidth={2}
      />
    ) : player.square ? (
      <>
        <Rect
          x={-r}
          y={-r}
          width={r * 2}
          height={r * 2}
          fill={split ? palette.split : fill}
          stroke={stroke}
          strokeWidth={2}
        />
        {split ? <Rect x={-r} y={-r} width={r} height={r * 2} fill={fill} /> : null}
      </>
    ) : (
      <>
        <Circle radius={r} fill={split ? palette.split : fill} stroke={stroke} strokeWidth={2} />
        {split ? <Wedge radius={r} angle={180} rotation={90} fill={fill} /> : null}
        <Circle radius={r} stroke={stroke} strokeWidth={2} />
      </>
    )
  return (
    <Group id={player.id} x={x} y={y} opacity={hidden ? 0 : 1}>
      {selected ? <Circle radius={r + 4} stroke={palette.select} strokeWidth={2.5} /> : null}
      {body}
      {label != null && label.length > 0 ? (
        <Text
          text={label}
          width={r * 2}
          height={r * 2}
          offsetX={r}
          offsetY={r}
          align="center"
          verticalAlign="middle"
          fontSize={Math.max(6, r * 0.95)}
          fontStyle="bold"
          fill={split ? palette.ink : onHex(player.color)}
          listening={false}
        />
      ) : null}
    </Group>
  )
}

function Note({
  note,
  w,
  h,
  selected,
  hidden,
  palette,
}: {
  note: DNote
  w: number
  h: number
  selected: boolean
  hidden: boolean
  palette: ScenePalette
}) {
  // Capped like the tokens, so a comment never dwarfs the players on a wide canvas.
  const size = Math.min(14, Math.max(8, w * 0.026))
  const boxW = Math.min(w * 0.4, Math.max(size * 5, note.text.length * size * 0.62 + size * 1.4))
  return (
    <Group id={note.id} x={note.x * w} y={note.y * h} opacity={hidden ? 0 : 1}>
      <Rect
        width={boxW}
        height={size * 2.1}
        fill={palette.note}
        stroke={selected ? palette.select : palette.noteBorder}
        strokeWidth={selected ? 2.5 : 1}
        cornerRadius={3}
      />
      <Text
        text={note.text}
        x={size * 0.6}
        y={size * 0.55}
        width={boxW - size * 1.2}
        fontSize={size}
        fill={palette.noteInk}
        listening={false}
      />
    </Group>
  )
}

function Strokes({
  type,
  from,
  to,
  via,
  color,
  unit,
  selected,
  ghost,
  palette,
}: {
  palette: ScenePalette
  type: LineType
  from: Pt
  to: Pt
  via?: readonly Pt[]
  color: string
  unit: number
  selected: boolean
  ghost?: boolean
}) {
  const shape = lineShape(type, from, to, unit, via)
  const width = Math.max(1.5, unit * (selected ? 0.3 : 0.19))
  const stroke = ghost || selected ? palette.select : color
  return (
    <>
      {shape.parts.map((part, i) => (
        <Line
          key={i}
          points={part.points}
          stroke={stroke}
          strokeWidth={width}
          dash={part.dash}
          lineCap="round"
          lineJoin="round"
          hitStrokeWidth={Math.max(14, unit * 2)}
        />
      ))}
      {shape.arrow ? (
        <Line points={shape.arrow} closed fill={stroke} stroke={stroke} strokeWidth={1} />
      ) : null}
      {shape.dot ? (
        <Circle x={shape.dot.x} y={shape.dot.y} radius={shape.dot.r} fill={stroke} />
      ) : null}
    </>
  )
}

/**
 * The whole diagram as one Konva scene. Thumbnails render this same component with
 * `interactive={false}` at a smaller size, so there is one drawing path.
 */
export const DiagramScene = memo(function DiagramScene({
  diagram,
  width,
  height,
  preset = null,
  palette = DEFAULT_PALETTE,
  flip = false,
  zoom = 1,
  interactive = true,
  selection = NO_IDS,
  ghost = null,
  marquee = null,
  lasso = null,
  hidden = null,
  onStagePoint,
  onItemDown,
  onItemDouble,
}: DiagramSceneProps) {
  const field = fieldView(preset)
  const unit = tokenRadius(width)
  const picked = new Set(selection)
  const place = stagePlacement({ width, height, zoom, flip })
  const mirror = (p: Pt): Pt => (flip ? { x: 1 - p.x, y: p.y } : p)
  // Flip is view only: the diagram is mirrored here, and pointer points are mirrored back.
  const shown: Diagram = flip
    ? {
        ...diagram,
        players: diagram.players.map((p) => ({ ...p, x: 1 - p.x })),
        notes: diagram.notes.map((n) => ({ ...n, x: 1 - n.x })),
        lines: diagram.lines.map((l) => ({ ...l, points: l.points.map(mirror) })),
      }
    : diagram
  const shownGhost =
    ghost != null && flip ? { ...ghost, from: mirror(ghost.from), to: mirror(ghost.to) } : ghost
  const shownMarquee =
    marquee != null && flip ? { a: mirror(marquee.a), b: mirror(marquee.b) } : marquee
  const shownLasso = lasso != null && flip ? lasso.map(mirror) : lasso
  // The relative pointer position already undoes the Stage's zoom.
  const norm = (stage: Konva.Stage | null): Pt | null => {
    const p = stage?.getRelativePointerPosition()
    return p == null ? null : fromStage(p, { width, height, flip })
  }
  const stagePhase =
    (phase: 'down' | 'move' | 'up') => (e: Konva.KonvaEventObject<PointerEvent | MouseEvent>) => {
      const at = norm(e.target.getStage())
      if (at != null) onStagePoint?.(phase, at, e.evt)
    }
  // The item under the pointer is the nearest ancestor that carries one of our ids.
  const itemDown = (e: Konva.KonvaEventObject<PointerEvent | MouseEvent>, id: string) => {
    e.cancelBubble = true
    const at = norm(e.target.getStage())
    if (at != null) onItemDown?.(id, at, e.evt)
  }
  const playersById = new Map(shown.players.map((p) => [p.id, p]))

  return (
    <Stage
      width={width}
      height={height}
      listening={interactive}
      scaleX={zoom}
      scaleY={zoom}
      x={place.x}
      y={place.y}
      onPointerDown={stagePhase('down')}
      onPointerMove={stagePhase('move')}
      onPointerUp={stagePhase('up')}
      style={{ touchAction: 'none', display: 'block' }}
    >
      <Layer listening={false}>
        <Rect x={-width} y={-height} width={width * 3} height={height * 3} fill={palette.field} />
        {field.endZones.map((zone, i) => (
          <Rect
            key={i}
            x={-width}
            y={zone.y0 * height}
            width={width * 3}
            height={(zone.y1 - zone.y0) * height}
            fill={palette.endZone}
          />
        ))}
        {width >= 300 ? (
          // One shape for every column, so a redraw doesn't rebuild ~85 line nodes.
          <Shape
            sceneFunc={(ctx, shape) => {
              const step = width * 0.0355
              ctx.beginPath()
              for (let x = -width; x <= width * 2; x += step) {
                ctx.moveTo(x, -height)
                ctx.lineTo(x, height * 2)
              }
              ctx.strokeShape(shape)
            }}
            stroke={palette.grid}
            strokeWidth={1}
          />
        ) : null}
        {field.marks.map((mark) => (
          <Group key={mark.y}>
            <Line
              points={[-width, mark.y * height, width * 2, mark.y * height]}
              stroke={mark.kind === 'goal' ? palette.goal : palette.yard}
              strokeWidth={mark.kind === 'goal' ? 2.5 : 1}
            />
            {mark.label != null && width > 160 ? (
              <>
                <Text
                  text={String(mark.label)}
                  x={width * 0.155}
                  y={mark.y * height - width * 0.031 * 1.1}
                  fontSize={width * 0.031}
                  fontStyle="bold"
                  fill={palette.number}
                />
                <Text
                  text={String(mark.label)}
                  x={width * 0.845 - width * 0.031 * 1.6}
                  y={mark.y * height - width * 0.031 * 1.1}
                  width={width * 0.031 * 1.6}
                  align="right"
                  fontSize={width * 0.031}
                  fontStyle="bold"
                  fill={palette.number}
                />
              </>
            ) : null}
          </Group>
        ))}
        <Line
          points={[-width, LOS_Y * height, width * 2, LOS_Y * height]}
          stroke={palette.los}
          strokeWidth={interactive ? 3 : 2}
        />
      </Layer>
      <Layer>
        {shown.lines.map((line) => {
          const player = playersById.get(line.playerId)
          const end = line.points[line.points.length - 1]
          if (player == null || end == null) return null
          return (
            <Group key={line.id} id={line.id} onPointerDown={(e) => itemDown(e, line.id)}>
              <Strokes
                type={line.type}
                from={{ x: player.x * width, y: player.y * height }}
                to={{ x: end.x * width, y: end.y * height }}
                via={line.points.slice(0, -1).map((p) => ({ x: p.x * width, y: p.y * height }))}
                color={lineHex(line.color, { white: palette.lineWhite, black: palette.lineBlack })}
                unit={unit}
                selected={picked.has(line.id)}
                palette={palette}
              />
            </Group>
          )
        })}
        {shownGhost ? (
          <Strokes
            type={shownGhost.type}
            from={{ x: shownGhost.from.x * width, y: shownGhost.from.y * height }}
            to={{ x: shownGhost.to.x * width, y: shownGhost.to.y * height }}
            color={lineHex(shownGhost.color, {
              white: palette.lineWhite,
              black: palette.lineBlack,
            })}
            unit={unit}
            selected={false}
            ghost
            palette={palette}
          />
        ) : null}
      </Layer>
      <Layer>
        {shown.players.map((player) => (
          <Group
            key={player.id}
            onPointerDown={(e) => itemDown(e, player.id)}
            onDblClick={() => onItemDouble?.(player.id)}
            onDblTap={() => onItemDouble?.(player.id)}
          >
            <Token
              player={player}
              w={width}
              h={height}
              selected={picked.has(player.id)}
              hidden={hidden === player.id}
              palette={palette}
            />
          </Group>
        ))}
        {shown.notes.map((note) => (
          <Group
            key={note.id}
            onPointerDown={(e) => itemDown(e, note.id)}
            onDblClick={() => onItemDouble?.(note.id)}
            onDblTap={() => onItemDouble?.(note.id)}
          >
            <Note
              note={note}
              w={width}
              h={height}
              selected={picked.has(note.id)}
              hidden={hidden === note.id}
              palette={palette}
            />
          </Group>
        ))}
      </Layer>
      <Layer listening={false}>
        {shownMarquee ? (
          <Rect
            x={Math.min(shownMarquee.a.x, shownMarquee.b.x) * width}
            y={Math.min(shownMarquee.a.y, shownMarquee.b.y) * height}
            width={Math.abs(shownMarquee.b.x - shownMarquee.a.x) * width}
            height={Math.abs(shownMarquee.b.y - shownMarquee.a.y) * height}
            stroke={palette.select}
            dash={[6, 4]}
            fill={palette.selectFill}
          />
        ) : null}
        {shownLasso && shownLasso.length > 1 ? (
          <Line
            points={shownLasso.flatMap((p) => [p.x * width, p.y * height])}
            stroke={palette.select}
            dash={[6, 4]}
            closed
            fill={palette.selectFill}
          />
        ) : null}
      </Layer>
    </Stage>
  )
})
