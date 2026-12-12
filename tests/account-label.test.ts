import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { AccountMenu } from '../src/app/AccountMenu'
import { accountLabel } from '../src/lib/account'

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.tsx?$/.test(name) ? [path] : []
  })
}

function menu(name: string, variant: 'avatar' | 'sidebar' = 'sidebar'): string {
  return renderToStaticMarkup(
    createElement(MemoryRouter, null, createElement(AccountMenu, { name, variant })),
  )
}

describe('account label', () => {
  it('is the email once the session is in', () => {
    expect(accountLabel('coach@example.com', null)).toBe('coach@example.com')
    expect(accountLabel('coach@example.com', 'Coach Kim')).toBe('coach@example.com')
  })

  it('is the demo name only in the demo, and empty while a real session loads', () => {
    expect(accountLabel(undefined, 'Coach Kim')).toBe('Coach Kim')
    expect(accountLabel(null, null)).toBe('')
    expect(accountLabel('', null)).toBe('')
  })

  it('draws a placeholder, not a name, while the session loads', () => {
    for (const variant of ['avatar', 'sidebar'] as const) {
      const html = menu('', variant)
      expect(html).toContain('data-testid="account-loading"')
      expect(html).not.toContain('Signed in')
    }
    const html = menu('coach@example.com')
    expect(html).toContain('coach@example.com')
    expect(html).toContain('Signed in')
    expect(html).not.toContain('account-loading')
  })

  it('leaves no page falling back to a made-up coach name', () => {
    for (const file of sources('src')) {
      const text = readFileSync(file, 'utf8')
      expect(text, file).not.toMatch(/user\.email \?\? '(Coach|Coach Kim)'/)
      expect(text, file).not.toContain("fixture ? 'Coach Diaz' : 'Account'")
    }
  })
})
