import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { weekOf } from '../src/activity/stats'
import { ActivityPage } from '../src/team/ActivityPage'
import { playersEmptyState, weekHeading } from '../src/team/activityView'
import {
  inviteNeedsConsent,
  inviteProblem,
  looksLikeEmail,
  removeBlocked,
} from '../src/team/members'
import {
  checkGradYear,
  checkHeight,
  checkJersey,
  checkName,
  checkWeight,
  duplicateJerseys,
  jerseyTakenBy,
  plural,
  ROSTER_ERRORS,
} from '../src/team/roster'
import { RosterSheetPage } from '../src/team/RosterSheetPage'
import { TeamPage } from '../src/team/TeamPage'

describe('roster cell checks', () => {
  it('rejects the values the add-player row rejects, with the same messages', () => {
    expect(checkJersey('150')).toEqual({ ok: false, error: ROSTER_ERRORS.jersey })
    expect(checkJersey('-1')).toEqual({ ok: false, error: ROSTER_ERRORS.jersey })
    expect(checkJersey('#7')).toEqual({ ok: true, value: 7 })
    expect(checkJersey('')).toEqual({ ok: true, value: null })
    expect(checkName('   ')).toEqual({ ok: false, error: 'Enter a name' })
    expect(checkName('  Marcus   Hill ')).toEqual({ ok: true, value: 'Marcus Hill' })
    expect(ROSTER_ERRORS.jersey).toBe('Numbers are 0–99')
  })

  it('rejects out-of-range grad years, heights and weights', () => {
    expect(checkGradYear('1800')).toEqual({ ok: false, error: ROSTER_ERRORS.gradYear })
    expect(checkGradYear('2027')).toEqual({ ok: true, value: 2027 })
    expect(checkWeight('abc')).toEqual({ ok: false, error: ROSTER_ERRORS.weight })
    expect(checkWeight('185 lbs')).toEqual({ ok: true, value: 185 })
    expect(checkWeight('20')).toEqual({ ok: false, error: ROSTER_ERRORS.weight })
    expect(checkHeight('tall')).toEqual({ ok: false, error: ROSTER_ERRORS.height })
    expect(checkHeight(`5'10"`)).toEqual({ ok: true, value: 70 })
  })
})

describe('roster counts and numbers', () => {
  it('pluralizes', () => {
    expect(plural(1, 'player')).toBe('1 player')
    expect(plural(0, 'player')).toBe('0 players')
    expect(plural(25, 'player')).toBe('25 players')
  })

  it('finds numbers worn twice and who else wears one', () => {
    const roster = [
      { id: 'a', name: 'A', jersey: 12 },
      { id: 'b', name: 'B', jersey: 12 },
      { id: 'c', name: 'C', jersey: 3 },
      { id: 'd', name: 'D', jersey: null },
      { id: 'e', name: 'E', jersey: null },
    ]
    const shared = duplicateJerseys(roster)
    expect([...shared.keys()]).toEqual([12])
    expect(shared.get(12)?.map((player) => player.id)).toEqual(['a', 'b'])
    expect(jerseyTakenBy(roster, 12, 'a').map((player) => player.id)).toEqual(['b'])
    expect(jerseyTakenBy(roster, 3, 'c')).toEqual([])
    expect(jerseyTakenBy(roster, 3).map((player) => player.id)).toEqual(['c'])
    expect(jerseyTakenBy(roster, null)).toEqual([])
  })
})

describe('activity view', () => {
  const NOW = new Date(2026, 11, 10, 12, 0) // Thu Dec 10 2026

  it('labels the current week with its dates', () => {
    const week = weekOf(NOW)
    expect(weekHeading(week, 0)).toEqual({ title: 'This week', range: week.label })
    expect(week.label).toMatch(/7/)
    expect(week.label).toMatch(/13/)
    expect(weekHeading(weekOf(NOW, -1), -1).title).toBe('Last week')
    expect(weekHeading(weekOf(NOW, -3), -3).title).toBe('3 weeks ago')
  })

  it('tells "nobody has an account" apart from "filters hide everyone"', () => {
    expect(playersEmptyState(0, 0)).toBe('no-accounts')
    expect(playersEmptyState(4, 0)).toBe('filtered')
    expect(playersEmptyState(4, 2)).toBeNull()
  })

  it('shows the dated week label on the dashboard', () => {
    const html = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(ActivityPage, { now: NOW })),
    )
    expect(html).toContain('This week')
    expect(html).toContain(weekOf(NOW).label)
  })
})

describe('invites', () => {
  it('needs a name and a real-looking email for every role, consent only for players', () => {
    const coach = { name: '', email: '', role: 'coach', consent: false }
    expect(inviteProblem(coach)).toBe('Enter a name')
    expect(inviteProblem({ ...coach, name: 'Pat' })).toBe('Enter an email address')
    expect(inviteProblem({ ...coach, name: 'Pat', email: 'pat@' })).toBe('Check the email address')
    expect(inviteProblem({ ...coach, name: 'Pat', email: 'pat@example.com' })).toBeNull()
    const player = { name: 'Sam', email: 'sam@example.com', role: 'player', consent: false }
    expect(inviteProblem(player)).toBe('Confirm consent to invite a player')
    expect(inviteProblem({ ...player, consent: true })).toBeNull()
    expect(inviteNeedsConsent('player')).toBe(true)
    expect(inviteNeedsConsent('coach')).toBe(false)
    expect(inviteNeedsConsent('head_coach')).toBe(false)
    expect(looksLikeEmail(' a@b.co ')).toBe(true)
    expect(looksLikeEmail('a b@c.co')).toBe(false)
  })
})

describe('removing members', () => {
  const head = { name: 'Coach Kim', roleCode: 'head_coach' as const, status: 'Active' as const }
  const coach = { name: 'Coach Diaz', roleCode: 'coach' as const, status: 'Active' as const }

  it('keeps the only head coach on the team', () => {
    expect(removeBlocked(head, [head, coach], true)).toMatch(/only head coach/)
    expect(removeBlocked(head, [head, coach], false)).toMatch(/^Coach Kim is the only head coach/)
    expect(removeBlocked(coach, [head, coach], false)).toBeNull()
  })

  it('allows it when another head coach is active', () => {
    const second = { ...head, name: 'Coach Lee' }
    expect(removeBlocked(head, [head, second], true)).toBeNull()
    const invited = { ...second, status: 'Pending' as const }
    expect(removeBlocked(head, [head, invited], true)).toMatch(/only head coach/)
  })
})

describe('team pages (no backend)', () => {
  const render = (page: () => React.ReactElement) =>
    renderToStaticMarkup(createElement(MemoryRouter, null, createElement(page)))

  it('the roster sheet shows its count once loaded, with no duplicate-number warning for the demo', () => {
    const html = render(RosterSheetPage)
    expect(html).toContain('25 players')
    expect(html).not.toContain('Loading…')
    expect(html).not.toContain('Same number on more than one player')
  })

  it('the members list renders without a loading line in the demo', () => {
    const html = render(TeamPage)
    expect(html).toContain('Coach Diaz')
    expect(html).not.toContain('Loading team')
  })
})
