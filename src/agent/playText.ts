import { LOS_Y, VIEW_YARDS } from '../diagram/geometry'
import { nextId } from '../diagram/model'
import { applyPreset, clearSide, type Preset, type PresetSide } from '../diagram/presets'
import { assignSlots, sideTokens } from '../diagram/templates'
import type { Diagram, DLine, DNote, DPlayer, LineType, Pt } from '../diagram/types'
import { slotPosition } from '../diagram/draftPreview'
import { FIELD_WIDTH } from '../play/coords'
import { JobError, jobLegs, jobLine, parseJob, stepsOf, stepsText } from './jobs'

/**
 * A drawing as text a person or a browser agent can read and type:
 *
 *   Offense: Gun Trips Right
 *   X: up 10, up 10 in 7
 *   Z at up -3, left -14: go
 *   LT: block up 1
 *   Defense: Cover 3 Shell
 *   FS: up 5
 *   Note: Read the free safety
 *
 * `formatPlay` writes the open drawing this way and `applyPlayText` puts text back on it.
 * Applying only touches what the text names, and applying unchanged text changes nothing.
 */
const LINE_WORDS: readonly [LineType, string][] = [
  ['segmentedBlock', 'segmented block'],
  ['checkRelease', 'check release'],
  ['dashedRoute', 'dashed'],
  ['block', 'block'],
  ['motion', 'motion'],
  ['path', 'line'],
]

/** Stands for a side whose players were placed by hand, not from a formation. */
const AS_DRAWN = 'as drawn'
const NONE = 'none'
const HOLD = 'holds'

const round1 = (v: number) => Math.round(v * 10) / 10 + 0
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

const toYards = (p: Pt) => ({
  up: round1((LOS_Y - p.y) * VIEW_YARDS),
  left: round1((0.5 - p.x) * FIELD_WIDTH),
})
const toPoint = (up: number, left: number): Pt => ({
  x: clamp01(0.5 - left / FIELD_WIDTH),
  y: clamp01(LOS_Y - up / VIEW_YARDS),
})

interface Token {
  player: DPlayer
  slot: string
}

function tokensOf(d: Diagram, side: PresetSide): Token[] {
  const tokens = sideTokens(d, side)
  const slots = assignSlots(tokens, side)
  return tokens.map((player, i) => ({ player, slot: slots[i] || `p${i + 1}` }))
}

/** The preset every one of a side's slots belongs to, or null when they were placed by hand. */
function formationOf(tokens: readonly Token[], side: PresetSide, presets: readonly Preset[]) {
  const at = new Map(tokens.map((token) => [token.slot, toYards(token.player)]))
  const near = (preset: Preset) =>
    preset.spots.filter((spot) => {
      const spotAt = at.get(spot.slot)
      return spotAt != null && spotAt.up === round1(spot.dx) && spotAt.left === round1(spot.dy)
    }).length
  // Most players still on their spots, and at least half: a moved receiver is "at", not a new look.
  const fits = presets
    .filter((p) => p.side === side && p.spots.length === tokens.length)
    .filter((p) => p.spots.every((spot) => at.has(spot.slot)))
    .map((preset) => ({ preset, score: near(preset) }))
    .filter((item) => item.score * 2 >= tokens.length)
    .sort((a, b) => b.score - a.score)
  return fits[0]?.preset ?? null
}

function playerLine(d: Diagram, token: Token, side: PresetSide, preset: Preset | null): string {
  const { player, slot } = token
  const at = toYards(player)
  const spot = preset?.spots.find((item) => item.slot === slot)
  const onSpot = spot != null && at.up === round1(spot.dx) && at.left === round1(spot.dy)
  const name = onSpot ? slot.toUpperCase() : `${slot.toUpperCase()} at up ${at.up}, left ${at.left}`
  const line = d.lines.find((item) => item.playerId === player.id)
  if (line == null) return `${name}: ${HOLD}`
  let from = at
  const legs = line.points.map((point) => {
    const next = toYards(point)
    const leg = { to: { dx: round1(next.up - from.up), dy: round1(next.left - from.left) } }
    from = next
    return leg
  })
  const steps = stepsText(
    stepsOf(legs, { position: slotPosition(slot, side), align: { dx: at.up, dy: at.left } }),
  )
  const word = LINE_WORDS.find(([type]) => type === line.type)?.[1]
  return `${name}: ${word == null ? '' : `${word} `}${steps || HOLD}`
}

/** The open drawing as text, every player listed. */
export function formatPlay(d: Diagram, presets: readonly Preset[]): string {
  const lines: string[] = []
  for (const side of ['offense', 'defense'] as const) {
    const tokens = tokensOf(d, side)
    const title = side === 'offense' ? 'Offense' : 'Defense'
    if (tokens.length === 0) {
      lines.push(`${title}: ${NONE}`)
      continue
    }
    const preset = formationOf(tokens, side, presets)
    lines.push(`${title}: ${preset?.name ?? AS_DRAWN}`)
    for (const token of tokens) lines.push(playerLine(d, token, side, preset))
  }
  for (const note of d.notes) lines.push(`Note: ${note.text}`)
  return lines.join('\n')
}

export type ApplyResult = { ok: true; diagram: Diagram } | { ok: false; errors: string[] }

const near = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 1e-3 && Math.abs(a.y - b.y) < 2e-3

/** One line for a screen reader or a browser agent: what is on the field right now. */
export function playSummary(d: Diagram, presets: readonly Preset[]): string {
  const sides = (['offense', 'defense'] as const).map((side) => {
    const tokens = tokensOf(d, side)
    if (tokens.length === 0) return `No ${side}.`
    const name = formationOf(tokens, side, presets)?.name ?? AS_DRAWN
    const jobs = tokens.filter(({ player }) => d.lines.some((l) => l.playerId === player.id)).length
    const title = side === 'offense' ? 'Offense' : 'Defense'
    return `${title}: ${name}, ${tokens.length} players, ${jobs} with a line drawn.`
  })
  return sides.join(' ')
}

/** Put text on a drawing. Nothing changes unless every line can be read. */
export function applyPlayText(d: Diagram, text: string, presets: readonly Preset[]): ApplyResult {
  const errors: string[] = []
  const notes: string[] = []
  let side: PresetSide = 'offense'
  let out = d

  text.split('\n').forEach((raw, index) => {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) return
    const fail = (message: string) => errors.push(`Line ${index + 1}: ${message}`)
    const split = /^([^:]+):(.*)$/.exec(line)
    if (split == null) {
      fail('write it as “X: post 12”, “Offense: Gun Trips Right” or “Note: …”.')
      return
    }
    const head = split[1]!.trim()
    const body = split[2]!.trim()
    const word = head.toLowerCase()

    if (word === 'note') {
      if (body !== '') notes.push(body.slice(0, 80))
      return
    }
    if (word === 'offense' || word === 'defense' || word === 'formation') {
      side = word === 'defense' ? 'defense' : 'offense'
      if (body === '' || body.toLowerCase() === AS_DRAWN) return
      if (body.toLowerCase() === NONE) {
        out = clearSide(out, side)
        return
      }
      const preset = presets.find(
        (p) => p.side === side && p.name.toLowerCase() === body.toLowerCase(),
      )
      if (preset == null) {
        const names = presets.filter((p) => p.side === side).map((p) => p.name)
        fail(`there is no ${side} formation named “${body}”. Use one of: ${names.join(', ')}.`)
        return
      }
      if (formationOf(tokensOf(out, side), side, presets)?.key !== preset.key) {
        out = applyPreset(out, preset)
      }
      return
    }

    const who = /^([a-z0-9_]+)(?:\s+at\s+(.+))?$/i.exec(head)
    const tokens = tokensOf(out, side)
    const token = tokens.find((item) => item.slot === who?.[1]?.toLowerCase())
    if (who == null || token == null) {
      const slots = tokens.map((item) => item.slot.toUpperCase()).join(', ')
      fail(
        `no ${side} player “${head}”. ${slots === '' ? `Set the ${side} first.` : `Players: ${slots}.`}`,
      )
      return
    }
    let player = token.player
    if (who[2] != null) {
      const spot = /^up\s+(-?\d+(?:\.\d+)?)\s*,\s*left\s+(-?\d+(?:\.\d+)?)$/i.exec(who[2].trim())
      if (spot == null) {
        fail('write a spot as “at up -1, left 14”: yards past the line, then yards to our left.')
        return
      }
      const at = toPoint(Number(spot[1]), Number(spot[2]))
      if (!near(at, player)) player = { ...player, ...at }
    }
    const kind = LINE_WORDS.find(([, name]) => body.toLowerCase().startsWith(`${name} `))
    const jobText = kind == null ? body : body.slice(kind[1].length + 1).trim()
    const old = out.lines.find((item) => item.playerId === player.id)
    let line2: DLine | null = null
    if (jobText !== '' && jobText.toLowerCase() !== HOLD) {
      try {
        const job = parseJob(jobText)
        const yards = toYards(player)
        const runner = {
          position: slotPosition(token.slot, side),
          align: { dx: yards.up, dy: yards.left },
        }
        let { up, left } = yards
        const points = jobLegs(job, runner).map((leg) => {
          up += leg.to.dx
          left += leg.to.dy
          return toPoint(up, left)
        })
        const type = kind?.[0] ?? jobLine(job)
        const same =
          old != null &&
          old.type === type &&
          old.points.length === points.length &&
          old.points.every((point, i) => near(point, points[i]!))
        line2 = same
          ? old
          : {
              id: old?.id ?? nextId(out, 'l'),
              playerId: player.id,
              type,
              points,
              color: player.color,
            }
      } catch (error) {
        if (!(error instanceof JobError)) throw error
        fail(error.message)
        return
      }
    }
    if (player === token.player && line2 === (old ?? null)) return
    out = {
      ...out,
      players: out.players.map((p) => (p.id === player.id ? player : p)),
      lines: [
        ...out.lines.filter((item) => item.playerId !== player.id),
        ...(line2 == null ? [] : [line2]),
      ],
    }
  })

  if (errors.length > 0) return { ok: false, errors }
  out = withNotes(out, notes)
  return { ok: true, diagram: out }
}

/** Notes matched by order: the text of each kept one, new ones in the free top corner. */
function withNotes(d: Diagram, texts: readonly string[]): Diagram {
  if (texts.length === d.notes.length && texts.every((t, i) => t === d.notes[i]!.text)) return d
  let out: Diagram = { ...d, notes: [] }
  texts.forEach((text, i) => {
    const old = d.notes[i]
    const note: DNote =
      old != null
        ? { ...old, text }
        : {
            id: nextId({ ...d, notes: [...d.notes, ...out.notes] }, 'n'),
            x: 0.02,
            y: 0.04 + i * 0.08,
            text,
          }
    out = { ...out, notes: [...out.notes, note] }
  })
  return out
}
