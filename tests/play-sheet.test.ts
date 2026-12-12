import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it } from 'vitest'
import {
  EMPTY_RULE,
  isCompleteRule,
  missingFields,
  playCompletion,
  REQUIRED_FIELDS,
  RULE_FIELDS,
} from '../src/data/rules'
import { FIELD_WIDTH } from '../src/play/coords'
import {
  boardLayout,
  boardMark,
  boardOrder,
  BOARD_MARGIN,
  HIT_RADIUS,
  hitRadii,
  TOKEN_RADIUS,
} from '../src/playsheet/board'
import { demoPlay } from '../src/playsheet/demo'
import { hintGroup, ruleHint } from '../src/playsheet/hints'
import { PlaySheetPage } from '../src/playsheet/PlaySheetPage'
import { RuleView } from '../src/playsheet/RuleEditor'

const full = {
  ...EMPTY_RULE,
  alignment: 'a',
  assignment: 'b',
  adjustment: 'c',
  keyRead: 'd',
  recognize: 'e',
  react: 'f',
}

describe('the 3 A’s and 3 R’s', () => {
  it('requires alignment, assignment, adjustment, read, recognize and react', () => {
    expect(REQUIRED_FIELDS.map((field) => field.label)).toEqual([
      'Alignment',
      'Assignment',
      'Adjustment',
      'Read',
      'Recognize',
      'React',
    ])
    expect(RULE_FIELDS.filter((field) => field.phase === 'pre').map((f) => f.key)).toEqual([
      'alignment',
      'assignment',
      'adjustment',
    ])
    expect(RULE_FIELDS.filter((field) => field.phase === 'post').map((f) => f.key)).toEqual([
      'keyRead',
      'recognize',
      'react',
    ])
    expect(RULE_FIELDS.find((field) => field.key === 'notes')?.required).toBe(false)
  })

  it('counts blanks and whitespace as missing, and coaching points as optional', () => {
    expect(isCompleteRule(full)).toBe(true)
    expect(isCompleteRule({ ...full, notes: '' })).toBe(true)
    expect(missingFields({ ...full, react: '   ', adjustment: '' }).map((f) => f.key)).toEqual([
      'adjustment',
      'react',
    ])
    expect(missingFields(undefined)).toHaveLength(6)
  })

  it('reports which of our positions are done, like app.play_rule_gaps', () => {
    const result = playCompletion(
      ['qb', 'x', 'rb'],
      [
        { slot: 'qb', ...full },
        { slot: 'x', ...full, recognize: '' },
        { slot: 'fs', ...EMPTY_RULE },
      ],
    )
    expect(result).toEqual({ total: 3, complete: ['qb'], incomplete: ['x', 'rb'] })
  })
})

describe('play board', () => {
  const play = demoPlay()
  const layout = boardLayout(play, 'offense')

  it('draws all 22 players and flags our 11', () => {
    expect(layout.players).toHaveLength(22)
    expect(layout.players.filter((player) => player.ours)).toHaveLength(11)
    expect(layout.players.filter((player) => player.ours).every((p) => p.team === 'offense')).toBe(
      true,
    )
    expect(boardLayout(play, 'defense').players.filter((p) => p.ours)[0]?.team).toBe('defense')
  })

  it('puts the offense moving up, with its right sideline on the right', () => {
    const qb = layout.players.find((player) => player.id === 'qb')
    const fs = layout.players.find((player) => player.id === 'fs')
    expect(qb).toBeDefined()
    expect(fs).toBeDefined()
    // The QB is behind the line (below it), the deep safety is above it.
    expect(qb!.align.y).toBeGreaterThan(layout.los)
    expect(fs!.align.y).toBeLessThan(layout.los)
    // Every route that goes downfield ends higher on the board than it starts.
    const x = layout.players.find((player) => player.id === 'x')!
    expect(x.path[x.path.length - 1]!.y).toBeLessThan(x.align.y)
    expect(layout.sidelines[0]).toBe(BOARD_MARGIN)
    expect(layout.sidelines[1]).toBeCloseTo(BOARD_MARGIN + FIELD_WIDTH, 1)
    expect(layout.width).toBeCloseTo(FIELD_WIDTH + 2 * BOARD_MARGIN, 1)
  })

  it('keeps every player and route inside the board', () => {
    for (const player of layout.players) {
      for (const point of player.path) {
        expect(point.x).toBeGreaterThanOrEqual(0)
        expect(point.x).toBeLessThanOrEqual(layout.width)
        expect(point.y).toBeGreaterThanOrEqual(0)
        expect(point.y).toBeLessThanOrEqual(layout.height)
      }
    }
  })

  it('lists ours first, left to right', () => {
    const ordered = boardOrder(layout.players)
    expect(ordered.slice(0, 11).every((player) => player.ours)).toBe(true)
    const xs = ordered.slice(0, 11).map((player) => player.align.x)
    expect([...xs].sort((a, b) => a - b)).toEqual(xs)
  })

  it('marks chips the way coaches draw them', () => {
    expect(boardMark('qb', 'QB', 'offense')).toBe('QB')
    expect(boardMark('x', 'WR', 'offense')).toBe('X')
    expect(boardMark('mike', 'LB', 'defense')).toBe('M')
    expect(boardMark('fs', 'S', 'defense')).toBe('FS')
  })
})

function sheet(path: string): string {
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      { initialEntries: [path] },
      createElement(
        Routes,
        null,
        createElement(Route, { path: '/plays/:playId', element: createElement(PlaySheetPage) }),
      ),
    ),
  )
}

describe('board tap areas', () => {
  const layout = boardLayout(demoPlay(), 'offense')
  const hits = hitRadii(layout.players)
  const at = (id: string) => layout.players.find((player) => player.id === id)

  it('gives every player a tap area at least as big as the token', () => {
    expect(hits.size).toBe(layout.players.length)
    for (const radius of hits.values()) {
      expect(radius).toBeGreaterThanOrEqual(TOKEN_RADIUS)
      expect(radius).toBeLessThanOrEqual(HIT_RADIUS)
    }
  })

  it('keeps the line’s tap areas from covering each other', () => {
    const center = at('c')
    const guard = at('lg')
    expect(center).toBeDefined()
    expect(guard).toBeDefined()
    if (center == null || guard == null) return
    const apart = Math.hypot(center.align.x - guard.align.x, center.align.y - guard.align.y)
    expect((hits.get('c') ?? 0) + (hits.get('lg') ?? 0)).toBeLessThanOrEqual(apart + 0.011)
    for (const a of layout.players) {
      for (const b of layout.players) {
        const ra = hits.get(a.id) ?? 0
        const rb = hits.get(b.id) ?? 0
        if (a === b || ra === TOKEN_RADIUS || rb === TOKEN_RADIUS) continue
        const d = Math.hypot(a.align.x - b.align.x, a.align.y - b.align.y)
        expect(ra + rb).toBeLessThanOrEqual(d + 0.011)
      }
    }
  })
})

describe('example answers', () => {
  it('fits the example to the position', () => {
    expect(hintGroup('offense', 'WR')).toBe('receiver')
    expect(hintGroup('offense', 'TE')).toBe('receiver')
    expect(hintGroup('offense', 'QB')).toBe('qb')
    expect(hintGroup('offense', 'RB')).toBe('back')
    expect(hintGroup('offense', 'C')).toBe('line')
    expect(hintGroup('defense', 'DT')).toBe('front')
    expect(hintGroup('defense', 'LB')).toBe('backer')
    expect(hintGroup('defense', 'CB')).toBe('corner')
    expect(hintGroup('defense', 'S')).toBe('safety')
  })

  it('falls back on the side, never the other side’s examples', () => {
    expect(hintGroup('offense')).toBe('receiver')
    expect(hintGroup('offense', 'K')).toBe('receiver')
    expect(hintGroup('offense', 'CB')).toBe('receiver')
    expect(hintGroup('defense', null)).toBe('safety')
    expect(hintGroup('defense', 'WR')).toBe('safety')
  })

  it('never shows an offensive player a defensive example', () => {
    const defense = new Set<string>()
    for (const position of ['DE', 'LB', 'CB', 'S']) {
      for (const field of REQUIRED_FIELDS) defense.add(ruleHint(field.key, 'defense', position))
    }
    for (const position of ['QB', 'RB', 'WR', 'TE', 'LT', 'C', undefined]) {
      for (const field of REQUIRED_FIELDS) {
        const hint = ruleHint(field.key, 'offense', position)
        expect(hint).toMatch(/^e\.g\. /)
        expect(defense.has(hint)).toBe(false)
      }
    }
    expect(ruleHint('assignment', 'offense', 'WR')).not.toContain('Deep half')
    expect(ruleHint('notes', 'offense', 'WR')).toBe('Optional')
  })
})

describe('play sheet (no backend)', () => {
  it('gives coaches the board, a completion meter and a gated publish button', () => {
    const html = sheet('/plays/flood')
    expect(html).toContain('data-testid="play-board"')
    expect(html).toContain('Draft')
    expect(html).toMatch(/4 of 11 positions have all 3 A’s and 3 R’s/)
    expect(html).toContain('Players can’t see this play yet')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="sheet-publish"/)
    expect(html).toContain('Pre-snap')
    expect(html).toContain('Post-snap')
    expect(html).toContain('Scout look · optional')
  })

  it('opens a player on their own position, read-only, with no draft or meter', () => {
    const html = sheet('/plays/flood?roster=player')
    expect(html).toContain('Your job: H')
    expect(html).toContain('Corner at 10')
    expect(html).not.toContain('<textarea')
    expect(html).not.toContain('data-testid="sheet-meter"')
    expect(html).not.toContain('data-testid="sheet-publish"')
    expect(html).toContain('Watch in 3D')
  })

  it('lets a coach open any position from the URL', () => {
    const html = sheet('/plays/flood?pos=fs')
    expect(html).toContain('FS #')
    expect(html).toContain('scout look')
  })

  it('says why Publish is greyed out', () => {
    const html = sheet('/plays/flood')
    expect(html).toMatch(
      /<button[^>]*aria-describedby="sheet-publish-gate"[^>]*data-testid="sheet-publish"/,
    )
    expect(html).toContain('id="sheet-publish-gate"')
  })

  it('shows no red borders before the coach has typed anything', () => {
    const html = sheet('/plays/flood')
    expect(html).toContain('<textarea')
    expect(html).not.toContain('aria-invalid="true"')
    expect(html).not.toMatch(/class="rule-field"[^>]*data-missing="true"/)
  })

  it('gives a receiver receiver examples and a safety safety examples', () => {
    const receiver = sheet('/plays/flood?pos=x')
    expect(receiver).toContain('placeholder="e.g. Top of the numbers, on the ball"')
    expect(receiver).not.toContain('Deep half, nothing gets behind you')
    expect(receiver).not.toContain('vs Trips, rotate to the middle of the field')
    const safety = sheet('/plays/flood?pos=fs')
    expect(safety).toContain('placeholder="e.g. Deep half, nothing gets behind you"')
  })
})

describe('rule view', () => {
  it('flags missing answers on our side and skips blanks on the scout look', () => {
    const ours = renderToStaticMarkup(
      createElement(RuleView, { rule: { ...full, react: '' }, required: true }),
    )
    expect(ours).toContain('Not answered yet')
    const theirs = renderToStaticMarkup(
      createElement(RuleView, {
        rule: { ...EMPTY_RULE, assignment: 'Deep half' },
        required: false,
      }),
    )
    expect(theirs).toContain('Deep half')
    expect(theirs).not.toContain('Not answered yet')
    expect(theirs).not.toContain('Post-snap')
  })
})
