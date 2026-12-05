import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { ChartImportPage } from '../src/film/ChartImportPage'
import { FilmPage } from '../src/film/FilmPage'
import { formatDuration, formatGameDate, packWeekLabel, statusLabel } from '../src/film/filmView'

describe('film view helpers', () => {
  it('names each film state for coaches', () => {
    expect(statusLabel('charting')).toBe('Charting')
    expect(statusLabel('done')).toBe('Done')
  })

  it('formats game length', () => {
    expect(formatDuration(5_400_000)).toBe('1:30:00')
    expect(formatDuration(754_000)).toBe('12:34')
    expect(formatDuration(null)).toBe('—')
  })

  it('formats a game date without shifting the day', () => {
    expect(formatGameDate('2026-11-20')).toContain('20')
    expect(formatGameDate('2026-11-20')).toContain('2026')
    expect(formatGameDate(null)).toBe('—')
  })

  it('labels a scout pack week with its opponent', () => {
    expect(packWeekLabel('Lincoln High', 'Week of Nov 23')).toBe('Lincoln High · Week of Nov 23')
    expect(packWeekLabel(null, 'Week of Nov 23')).toBe('Week of Nov 23')
  })
})

describe('film page (no backend)', () => {
  const html = renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: ['/film'] }, createElement(FilmPage)),
  )

  it('shows the demo note and points to a Hudl export, with no upload', () => {
    expect(html).toContain('Game film')
    expect(html).toContain('Example film. Connect a backend')
    expect(html).toContain('Open a Hudl export')
    expect(html).toContain('href="/chart"')
    expect(html).not.toContain('type="file"')
    expect(html).not.toContain('storage')
  })

  it('lists games with status, details and actions', () => {
    expect(html).toContain('Lincoln at Central')
    expect(html).toContain('Lincoln High')
    expect(html).toContain('Charting')
    expect(html).toContain('Done')
    expect(html).toContain('Open export')
    expect(html).toContain('1:23:00')
    expect(html).toContain('the video is no longer available here')
    expect(html).not.toContain('Watch')
  })
})

describe('chart import page (no backend)', () => {
  const html = renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: ['/chart'] }, createElement(ChartImportPage)),
  )

  it('offers the zip and the folder, and says nothing is uploaded', () => {
    expect(html).toContain('Chart from film')
    expect(html).toContain('Open a Hudl export')
    expect(html).toContain('Choose zip')
    expect(html).toContain('Choose folder')
    expect(html).toContain('webkitdirectory')
    expect(html).toContain('never')
    expect(html).toContain('Example mode.')
  })
})
