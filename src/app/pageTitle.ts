import { useEffect } from 'react'
import { matchPath, useLocation } from 'react-router'
import { BRAND } from '@/lib/brand'

/** The tab title on the home page and anywhere without its own entry (index.html's title). */
export const DEFAULT_TITLE = `${BRAND.name}: ${BRAND.tagline}`

/** Route pattern to page name. The first match wins, so list specific paths first. */
const PAGE_NAMES: ReadonlyArray<readonly [pattern: string, name: string]> = [
  ['/login', 'Log in'],
  ['/signup', 'Create account'],
  ['/forgot-password', 'Forgot password'],
  ['/reset-password', 'Reset password'],
  ['/accept-invite', 'Accept invite'],
  ['/terms', 'Terms of Service'],
  ['/privacy', 'Privacy Policy'],
  ['/watch/*', 'Watch'],
  ['/team', 'Team'],
  ['/team/roster', 'Roster sheet'],
  ['/team/depth', 'Depth chart'],
  ['/team/activity', 'Activity'],
  ['/team/billing', 'Billing'],
  ['/playbook', 'Playbook'],
  ['/film', 'Game film'],
  ['/chart', 'Chart from film'],
  ['/chart/:gameId', 'Chart'],
  ['/plays/:playId', 'Play sheet'],
  ['/plays/:playId/reps', 'Scout reps'],
  ['/homework/:assignmentId', 'Homework'],
  ['/learn', 'Courses'],
  ['/learn/:course', 'Course'],
  ['/learn/:course/:slug', 'Lesson'],
  ['/admin', 'Admin'],
  ['/read', 'QB reads'],
  ['/diagram', 'Draw a play'],
  ['/draw', 'Draw a play'],
  ['/dev/editor', 'Draw a play'],
  ['/dev/calibrate', 'Calibrate'],
  ['/dev/detect', 'Detect players'],
]

/** "Playbook · Scheme HQ" for a known page; the default title for home and anything else. */
export function pageTitle(pathname: string): string {
  const entry = PAGE_NAMES.find(([pattern]) => matchPath(pattern, pathname) != null)
  return entry == null ? DEFAULT_TITLE : `${entry[1]} · ${BRAND.name}`
}

/** Keeps the browser tab title in step with the route. Mounted once, in the session layout. */
export function usePageTitle(): void {
  const { pathname } = useLocation()
  useEffect(() => {
    document.title = pageTitle(pathname)
  }, [pathname])
}
