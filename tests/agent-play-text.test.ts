import { describe, expect, it } from 'vitest'
import { applyPlayText, formatPlay, playSummary } from '../src/agent/playText'
import { applyPreset, PRESETS } from '../src/diagram/presets'
import { lineShape } from '../src/diagram/geometry'
import { createState } from '../src/diagram/model'
import { LINE_TYPES, type Diagram } from '../src/diagram/types'

const empty: Diagram = { ...createState().diagram, players: [], lines: [], notes: [] }
const preset = (name: string) => PRESETS.find((p) => p.name === name)!
const trips = applyPreset(empty, preset('Gun Trips Right'))
const both = applyPreset(trips, preset('Cover 3 Shell'))

function apply(d: Diagram, text: string): Diagram {
  const result = applyPlayText(d, text, PRESETS)
  if (!result.ok) throw new Error(result.errors.join('\n'))
  return result.diagram
}
const lineOf = (d: Diagram, label: string) => {
  const player = d.players.find((p) => p.label?.toLowerCase() === label)
  return d.lines.find((l) => l.playerId === player?.id)
}

describe('play as text', () => {
  it('writes every built-in formation and reads it back with nothing changed', () => {
    for (const item of PRESETS) {
      const d = applyPreset(empty, item)
      const text = formatPlay(d, PRESETS)
      expect(text, item.name).toContain(item.name)
      expect(apply(d, text), item.name).toBe(d)
      // The same words on an empty field draw the same side.
      expect(formatPlay(apply(empty, text), PRESETS), item.name).toBe(text)
    }
  })

  it('draws named routes, steps and blocks, and reads them back unchanged', () => {
    const d = apply(both, 'Z: post 12\nX: up 10, out 5\nLT: block up 1\nDefense:\nFS: up 5')
    expect(lineOf(d, 'z')?.points).toHaveLength(2)
    expect(lineOf(d, 'x')?.points).toHaveLength(2)
    const text = formatPlay(d, PRESETS)
    expect(text).toMatch(/^LT: block up 1$/m)
    expect(text).toMatch(/^FS: up 5$/m)
    expect(d.lines.map((l) => l.type).sort()).toEqual(['block', 'route', 'route', 'route'])
    expect(apply(d, text)).toBe(d)
    expect(formatPlay(apply(empty, text), PRESETS)).toBe(text)
  })

  it('changes only the players the text names', () => {
    const d = apply(both, 'Z: go\nX: slant')
    const next = apply(d, 'Z: curl')
    expect(lineOf(next, 'x')).toBe(lineOf(d, 'x'))
    expect(lineOf(next, 'z')).not.toEqual(lineOf(d, 'z'))
    expect(lineOf(apply(d, 'Z: holds'), 'z')).toBeUndefined()
  })

  it('moves a player and keeps the formation name', () => {
    const d = apply(both, 'Z at up -3, left -14: go')
    const text = formatPlay(d, PRESETS)
    expect(text).toContain('Offense: Gun Trips Right')
    expect(text).toMatch(/^Z at up -3, left -14: up/m)
    expect(apply(d, text)).toBe(d)
  })

  it('adds and drops notes', () => {
    const d = apply(both, 'Note: Read the free safety')
    expect(d.notes.map((n) => n.text)).toEqual(['Read the free safety'])
    expect(formatPlay(d, PRESETS)).toContain('Note: Read the free safety')
  })

  it('changes nothing when a line can’t be read, and says which and why', () => {
    const result = applyPlayText(both, 'Z: go\nQQ: go\nX: teleport\nOffense: Nope\nhello', PRESETS)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors).toHaveLength(4)
    expect(result.errors[0]).toMatch(/^Line 2: no offense player “QQ”/)
    expect(result.errors[1]).toMatch(/^Line 3: /)
    expect(result.errors[2]).toMatch(/Gun Trips Right/)
  })

  it('sums up the field in one line', () => {
    expect(playSummary(empty, PRESETS)).toBe('No offense. No defense.')
    expect(playSummary(apply(both, 'Z: go'), PRESETS)).toBe(
      'Offense: Gun Trips Right, 11 players, 1 with a line drawn. Defense: Cover 3 Shell, 11 players, 0 with a line drawn.',
    )
  })
})

describe('a line with a bend', () => {
  const from = { x: 0, y: 100 }
  const bend = { x: 0, y: 40 }
  const to = { x: 60, y: 40 }

  it('goes through the bend and points along the last step, for every line ending', () => {
    for (const type of LINE_TYPES) {
      const points = lineShape(type, from, to, 10, [bend]).parts[0]!.points
      const pairs = points.flatMap((x, i) => (i % 2 === 0 ? [[x, points[i + 1]]] : []))
      expect(pairs, type).toContainEqual([0, 40])
    }
    const arrow = lineShape('route', from, to, 10, [bend]).arrow!
    expect(arrow.slice(0, 2)).toEqual([60, 40])
    expect(arrow[2]).toBeLessThan(60)
  })

  it('draws a line with no bend as before, and ignores a bend with no length', () => {
    for (const type of LINE_TYPES) {
      expect(lineShape(type, from, to, 10, [from, to])).toEqual(lineShape(type, from, to, 10))
    }
  })
})
