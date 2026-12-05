import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import {
  clipFileKey,
  clipFromRead,
  filterClips,
  filterOptions,
  formatClipTime,
  matchExportFiles,
  NO_FILTER,
  orderAngles,
  playName,
  situation,
  snapFromTime,
  stepFrame,
  type ChartClip,
} from '../src/chart/chartClips'
import {
  matchFormation,
  normalizeFormation,
  offenseFormations,
  startChart,
} from '../src/chart/chartStart'
import { ClipPlayer } from '../src/chart/ClipPlayer'
import { findPreset } from '../src/diagram/presets'
import type { FormationTemplate } from '../src/diagram/templates'
import { compileChart } from '../src/editor/compileAdapter'
import type { ExportFile } from '../src/film/exportFiles'

function clip(over: Partial<ChartClip> = {}): ChartClip {
  return {
    id: 'c1',
    playNumber: 7,
    side: 'offense',
    quarter: 2,
    down: 3,
    distance: 6,
    hash: 'L',
    yardLine: -25,
    personnel: '11',
    formation: 'Trips Rt',
    result: 'Complete',
    gainLoss: 8,
    startMs: 0,
    endMs: 6000,
    snapMs: null,
    playId: null,
    files: [
      { angle: 'End Zone', fileName: 'Game/End Zone - Clip 007.mp4', size: 200 },
      { angle: 'Wide', fileName: 'Game/Wide - Clip 007.mp4', size: 100 },
    ],
    ...over,
  }
}

const file = (name: string, size: number): ExportFile => ({
  name,
  size,
  open: () => Promise.resolve(new Blob()),
})

describe('chart clip list', () => {
  const clips = [
    clip(),
    clip({ id: 'c2', playNumber: 8, side: 'defense', down: 1, formation: 'Ace' }),
    clip({ id: 'c3', playNumber: 9, down: 1, formation: null }),
  ]

  it('filters by side, down and formation', () => {
    expect(filterClips(clips, NO_FILTER)).toHaveLength(3)
    expect(filterClips(clips, { ...NO_FILTER, side: 'defense' }).map((c) => c.id)).toEqual(['c2'])
    expect(filterClips(clips, { ...NO_FILTER, down: 1 }).map((c) => c.id)).toEqual(['c2', 'c3'])
    expect(
      filterClips(clips, { side: 'offense', down: 'all', formation: 'Trips Rt' }).map((c) => c.id),
    ).toEqual(['c1'])
  })

  it('offers only the values the clips have', () => {
    expect(filterOptions(clips)).toEqual({
      sides: ['offense', 'defense'],
      downs: [1, 3],
      formations: ['Ace', 'Trips Rt'],
    })
  })

  it('describes the situation and names the play', () => {
    expect(situation(clip())).toBe('3rd & 6 · -25 · Q2')
    expect(situation(clip({ yardLine: 30, quarter: null }))).toBe('3rd & 6 · +30')
    expect(playName(clip())).toBe('Play 7 · Trips Rt')
    expect(playName(clip({ playNumber: null, formation: null }))).toBe('Charted play')
  })

  it('puts Wide first, then End Zone', () => {
    expect(orderAngles(['Tight', 'End Zone', 'Wide'])).toEqual(['Wide', 'End Zone', 'Tight'])
  })

  it('finds each angle in a re-opened export by name and size, whatever the folder', () => {
    const hits = matchExportFiles(
      [clip()],
      [file('Other folder/Wide - Clip 007.mp4', 100), file('End Zone - Clip 007.mp4', 999)],
    )
    expect(hits.get(clipFileKey('c1', 'Wide'))?.name).toBe('Other folder/Wide - Clip 007.mp4')
    expect(hits.has(clipFileKey('c1', 'End Zone'))).toBe(false)
  })

  it('steps one frame inside the clip and keeps the snap in range', () => {
    expect(stepFrame(1, 1, 5)).toBeCloseTo(1.033, 3)
    expect(stepFrame(0.01, -1, 5)).toBe(0)
    expect(stepFrame(4.99, 1, 5)).toBe(5)
    expect(snapFromTime(clip(), 1.2345)).toBe(1235)
    expect(snapFromTime(clip(), 9)).toBe(6000)
    expect(formatClipTime(64.5)).toBe('1:04.50')
  })

  it('builds an example clip from an export read on this computer', () => {
    const c = clipFromRead({
      playNumber: 3,
      tags: null,
      files: [
        { angle: 'Wide', fileName: 'Wide - Clip 003.mp4', size: 5, sha256: 'a', durationMs: 4200 },
      ],
    })
    expect(c).toMatchObject({ id: 'play-3', playNumber: 3, endMs: 4200, side: null })
  })
})

describe('chart start', () => {
  const ours: FormationTemplate = {
    id: '11111111-2222-4333-8444-555555555555',
    side: 'offense',
    name: 'Trips Rt',
    spots: findPreset('trips-rt')!.spots.slice(),
    archivedAt: null,
  }

  it('normalizes breakdown formation names', () => {
    expect(normalizeFormation('Gun Trips Rt')).toBe('gun trips right')
    expect(normalizeFormation('  SHOTGUN-Bunch  Lt ')).toBe('gun bunch left')
  })

  it('matches a team template first, then built-ins without "Gun"', () => {
    const withTeam = offenseFormations([ours])
    expect(matchFormation('TRIPS RT', withTeam)?.name).toBe('Trips Rt')
    const builtIn = offenseFormations([])
    expect(matchFormation('Trips Rt', builtIn)?.name).toBe('Gun Trips Right')
    expect(matchFormation('Pro Right Slot', builtIn)?.name).toBe('Pro Right Slot')
    expect(matchFormation('Wishbone', builtIn)).toBeNull()
    expect(matchFormation(null, builtIn)).toBeNull()
  })

  it('lines the offense up from the matched formation, and the play compiles', () => {
    const start = startChart({
      name: 'Play 7',
      side: 'offense',
      formation: 'Trips Rt',
      templates: [ours],
    })
    expect(start.formation).toBe('Trips Rt')
    expect(start.source.side).toBe('offense')
    expect(start.source.players).toHaveLength(11)
    expect(start.source.players.every((p) => p.legs.length === 0)).toBe(true)
    expect(start.source.ball.snap).toBe('shotgun')
    expect(compileChart(start.source, start.look).errors).toEqual([])
  })

  it('starts from a blank 11-on-11 when nothing matches', () => {
    const start = startChart({ name: 'Play 8', side: null, formation: 'Wishbone', templates: [] })
    expect(start.formation).toBeNull()
    expect(start.source.players).toHaveLength(11)
    expect(start.look.players).toHaveLength(11)
    expect(compileChart(start.source, start.look).errors).toEqual([])
  })

  it('charts our defense against the breakdown formation on a defense clip', () => {
    const start = startChart({
      name: 'Play 9',
      side: 'defense',
      formation: 'I-Formation',
      templates: [],
    })
    expect(start.source.side).toBe('defense')
    expect(start.look.side).toBe('offense')
    expect(start.look.name).toBe('I-Formation')
    expect(start.source.players.every((p) => p.legs.length === 0)).toBe(true)
    expect(compileChart(start.source, start.look).errors).toEqual([])
  })

  it('compiles from every built-in offense formation', () => {
    for (const f of offenseFormations([])) {
      const start = startChart({ name: 'X', side: 'offense', formation: f.name, templates: [] })
      expect(start.formation, f.name).not.toBeNull()
      expect(compileChart(start.source, start.look).errors, f.name).toEqual([])
    }
  })
})

describe('clip player', () => {
  it('keeps the video box ready for an overlay and offers angles, frames, rates and snap', () => {
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(ClipPlayer, {
          clip: clip({ snapMs: 1500 }),
          files: new Map([['Wide', file('Wide - Clip 007.mp4', 100)]]),
          onSnap: () => {},
        }),
      ),
    )
    expect(html).toContain('data-testid="clip-box"')
    expect(html).toMatch(/class="relative aspect-video/)
    expect(html).toContain('Wide')
    expect(html).toContain('End Zone')
    expect(html).toContain('Back one frame (,)')
    expect(html).toContain('Forward one frame (.)')
    expect(html).toContain('0.25×')
    expect(html).toContain('2×')
    expect(html).toContain('Set snap')
    expect(html).toContain('Snap at 0:01.50')
  })
})
