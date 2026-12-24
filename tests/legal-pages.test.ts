import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { PrivacyPage, TermsPage } from '../src/legal/LegalPages'
import { LEGAL, legalDetailsComplete } from '../src/legal/legalInfo'
import { SignupPage } from '../src/auth/pages'
import { LandingPage } from '../src/landing/LandingPage'

function render(page: ComponentType) {
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(page)))
}

describe('legal pages', () => {
  const terms = render(TermsPage)
  const privacy = render(PrivacyPage)

  it('renders both pages with their titles and a link to each other', () => {
    expect(terms).toContain('Terms of Service</h1>')
    expect(terms).toContain('href="/privacy"')
    expect(privacy).toContain('Privacy Policy</h1>')
    expect(privacy).toContain('href="/terms"')
  })

  it('marks unfilled business details and the draft so nothing reads as final', () => {
    if (LEGAL.draft) {
      expect(terms).toContain('data-testid="legal-draft"')
      expect(privacy).toContain('data-testid="legal-draft"')
    }
    if (LEGAL.email == null) expect(privacy).toContain('[contact email]')
    if (LEGAL.company == null) expect(terms).toContain('[legal business name]')
  })

  it('cannot leave draft while a business detail is still a placeholder', () => {
    if (!LEGAL.draft) expect(legalDetailsComplete(LEGAL)).toBe(true)
  })

  it('covers players and consent in the privacy policy', () => {
    expect(privacy).toContain('Players and children')
    expect(privacy).toContain('under 13')
    expect(privacy).toMatch(/never sell|don&#x27;t sell/)
  })

  it('keeps Hudl out of both pages', () => {
    for (const html of [terms, privacy]) {
      expect(html).not.toMatch(/hudl/i)
    }
  })

  it('says which play clips are stored and who can watch them', () => {
    expect(privacy).toContain('Play clips:')
    expect(privacy).toContain('never uploaded')
    expect(privacy).toMatch(/not its\s+stored play clips/)
  })
})

describe('legal links', () => {
  it('routes /terms and /privacy and gives them tab titles', () => {
    const router = readFileSync('src/app/router.tsx', 'utf8')
    expect(router).toContain("{ path: '/terms', element: <TermsPage /> }")
    expect(router).toContain("{ path: '/privacy', element: <PrivacyPage /> }")
    const titles = readFileSync('src/app/pageTitle.ts', 'utf8')
    expect(titles).toContain("['/terms', 'Terms of Service']")
    expect(titles).toContain("['/privacy', 'Privacy Policy']")
  })

  it('shows the agreement line on sign-up and invite acceptance', () => {
    const html = render(SignupPage)
    expect(html).toContain('By creating an account, you agree to the')
    expect(html).toContain('href="/terms"')
    expect(html).toContain('href="/privacy"')
    // The invite page reads window.location, so check its source instead of rendering it.
    const pages = readFileSync('src/auth/pages.tsx', 'utf8')
    const invite = pages.slice(pages.indexOf('export function AcceptInvitePage'))
    expect(invite).toContain('<LegalAgreement action="creating an account" />')
  })

  it('links both pages from the landing footer', () => {
    const html = renderToStaticMarkup(createElement(LandingPage))
    expect(html).toContain('href="/terms"')
    expect(html).toContain('href="/privacy"')
  })
})
