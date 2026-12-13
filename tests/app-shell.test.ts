import { describe, expect, it } from 'vitest'
import { DEFAULT_TITLE, pageTitle } from '../src/app/pageTitle'
import { accountName, displayNameOf } from '../src/auth/displayName'
import { roleLoading } from '../src/learn/courseView'
import { initialsOf } from '../src/lib/initials'

describe('page titles', () => {
  it('names each page, then the product', () => {
    expect(pageTitle('/playbook')).toBe('Playbook · Scheme HQ')
    expect(pageTitle('/login')).toBe('Log in · Scheme HQ')
    expect(pageTitle('/team')).toBe('Team · Scheme HQ')
    expect(pageTitle('/team/depth')).toBe('Depth chart · Scheme HQ')
    expect(pageTitle('/learn')).toBe('Courses · Scheme HQ')
    expect(pageTitle('/learn/football-fundamentals')).toBe('Course · Scheme HQ')
    expect(pageTitle('/learn/football-iq/what-is-a-formation')).toBe('Lesson · Scheme HQ')
  })

  it('matches pages with ids in the path', () => {
    expect(pageTitle('/plays/abc')).toBe('Play sheet · Scheme HQ')
    expect(pageTitle('/plays/abc/reps')).toBe('Scout reps · Scheme HQ')
    expect(pageTitle('/watch/abc')).toBe('Watch · Scheme HQ')
    expect(pageTitle('/watch/draft/key')).toBe('Watch · Scheme HQ')
    expect(pageTitle('/chart/game-1')).toBe('Chart · Scheme HQ')
  })

  it('keeps the default title on home and unknown paths', () => {
    expect(DEFAULT_TITLE).toBe('Scheme HQ: Install it. Learn it. Win Friday.')
    expect(pageTitle('/')).toBe(DEFAULT_TITLE)
    expect(pageTitle('/nowhere')).toBe(DEFAULT_TITLE)
  })
})

describe('account name', () => {
  const user = { email: 'jt@example.com', user_metadata: { display_name: ' Test Admin ' } }

  it('reads the display name from sign-up metadata', () => {
    expect(displayNameOf(user)).toBe('Test Admin')
    expect(displayNameOf({ email: 'a@b.co', user_metadata: { display_name: '  ' } })).toBeNull()
    expect(displayNameOf({ email: 'a@b.co', user_metadata: {} })).toBeNull()
    expect(displayNameOf(null)).toBeNull()
  })

  it('shows the display name in place of the signed-in email, so initials match Members', () => {
    expect(accountName('jt@example.com', user)).toBe('Test Admin')
    expect(initialsOf(accountName('jt@example.com', user))).toBe('TA')
  })

  it('falls back to the email, and keeps names a page chose itself', () => {
    expect(accountName('jt@example.com', { email: 'jt@example.com', user_metadata: {} })).toBe(
      'jt@example.com',
    )
    expect(accountName('Player', user)).toBe('Player')
    expect(accountName('Coach Kim', null)).toBe('Coach Kim')
  })
})

describe('course frame role', () => {
  it('waits for the session, then for its membership', () => {
    expect(roleLoading({ ready: false, session: null, membershipLoaded: false })).toBe(true)
    expect(roleLoading({ ready: true, session: {}, membershipLoaded: false })).toBe(true)
    expect(roleLoading({ ready: true, session: {}, membershipLoaded: true })).toBe(false)
    expect(roleLoading({ ready: true, session: null, membershipLoaded: true })).toBe(false)
  })
})
