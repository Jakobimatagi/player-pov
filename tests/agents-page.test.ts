import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { AgentsBody } from '../src/agents/AgentsPage'
import { ConsentCard } from '../src/agents/ConsentPage'
import { NO_SEAT, returnPlace, safeRedirect } from '../src/agents/agentsView'
import { isAgentsEnabled } from '../src/agents/flags'
import { TeamTabs } from '../src/team/TeamShell'

const noop = () => undefined
const request = {
  id: 'a',
  name: 'Claude',
  redirectUri: 'https://claude.ai/api/mcp/auth_callback',
  email: 'coach@demo.local',
}
const consent = (redirectUri = request.redirectUri, seat: boolean | null = true) =>
  renderToStaticMarkup(
    createElement(ConsentCard, {
      request: { ...request, redirectUri },
      seat,
      busy: false,
      onAnswer: noop,
    }),
  )

describe('connecting an agent', () => {
  it('stays hidden until it is switched on', () => {
    expect(isAgentsEnabled(undefined)).toBe(false)
    expect(isAgentsEnabled('')).toBe(false)
    expect(isAgentsEnabled('true')).toBe(true)
    const tabs = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TeamTabs)))
    expect(tabs).not.toContain('Agents')
  })

  it('shows where the access goes, not only the name the agent chose', () => {
    expect(consent()).toContain('<strong>claude.ai</strong>')
    expect(consent('https://claude.ai.evil.example/cb')).toContain(
      '<strong>claude.ai.evil.example</strong>',
    )
    expect(consent('http://127.0.0.1:4000/cb')).toContain('an app on this computer')
    expect(consent()).not.toContain('on this computer')
    expect(returnPlace('not a url').host).toBe('an unknown address')
    expect(returnPlace('https://user@evil.example/claude.ai').host).toBe('evil.example')
  })

  it('says what the agent can’t do and when access is off', () => {
    expect(consent()).toContain('See player names')
    expect(consent()).not.toContain(NO_SEAT)
    expect(consent(undefined, false)).toContain('turned on for you on this team yet')
  })

  it('never sends the coach to an address that runs as code', () => {
    expect(safeRedirect('javascript:alert(1)')).toBeNull()
    expect(safeRedirect(' JavaScript:alert(1)')).toBeNull()
    expect(safeRedirect('data:text/html,x')).toBeNull()
    expect(safeRedirect('https://claude.ai/cb?code=1')).toBe('https://claude.ai/cb?code=1')
    expect(safeRedirect('cursor://cb?code=1')).toBe('cursor://cb?code=1')
  })

  it('names the agent on each Disconnect button', () => {
    const html = renderToStaticMarkup(
      createElement(AgentsBody, {
        seat: true,
        agents: [{ clientId: 'c', name: 'Claude', since: '2026-12-31T12:00:00Z' }],
        error: null,
        onDisconnect: noop,
      }),
    )
    expect(html).toContain('aria-label="Disconnect Claude"')
    expect(html).toContain('https://www.schemehq.app/mcp')
  })
})
