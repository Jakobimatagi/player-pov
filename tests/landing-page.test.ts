import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LandingPage } from '../src/landing/LandingPage'

describe('landing page', () => {
  const html = renderToStaticMarkup(createElement(LandingPage))

  it('holds paid plans as Coming soon while checkout is off', () => {
    expect(html.match(/Coming soon/g)).toHaveLength(2)
    expect(html).not.toContain('Start with Team')
    expect(html).not.toContain('Start with Program')
    expect(html).toContain('Paid plans open soon.')
    expect(html).toContain('Start free')
  })

  it('sells charting from Hudl film, not film storage, and marks it as not shipped yet', () => {
    expect(html).not.toMatch(/\d+ GB/)
    expect(html).not.toContain('Need more film')
    expect(html).toContain('Chart plays from your Hudl film')
    expect(html).toContain('Keep Hudl.')
    expect(html).toContain('never leaves your computer')
    // Starter's row is off; Team, Program and the Hudl section carry the tag.
    expect(html.match(/Coming this season/g)).toHaveLength(3)
  })

  it('gives every image alt text', () => {
    const images = html.match(/<img [^>]*>/g) ?? []
    expect(images.length).toBeGreaterThan(0)
    for (const img of images) expect(img).toMatch(/alt="[^"]+"/)
  })

  it('shows the demo video muted, with controls and a label, and never autoplays', () => {
    const videos = html.match(/<video [^>]*>/g) ?? []
    expect(videos).toHaveLength(1)
    const video = videos[0]
    expect(video).toMatch(/aria-label="[^"]+"/)
    expect(video).toMatch(/poster="[^"]+"/)
    expect(video).toContain('controls')
    expect(video).toContain('muted')
    expect(video).toContain('preload="none"')
    expect(video).not.toContain('autoplay')
    expect(html).toContain('src="/landing/draw-a-play.mp4"')
  })
})
