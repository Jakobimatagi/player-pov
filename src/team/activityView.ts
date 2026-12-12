import type { Week } from '../activity/stats'

export interface WeekHeading {
  title: string
  range: string
}

/** "This week" over "Dec 7 – Dec 13", so the current week still shows its dates. */
export function weekHeading(week: Pick<Week, 'label'>, weekIndex: number): WeekHeading {
  const back = -weekIndex
  const title = back <= 0 ? 'This week' : back === 1 ? 'Last week' : `${back} weeks ago`
  return { title, range: week.label }
}

/**
 * Why the players list is empty. Roster rows only count once the player has an app account,
 * so a team with nobody signed up yet is not a filter problem.
 */
export function playersEmptyState(total: number, shown: number): 'no-accounts' | 'filtered' | null {
  if (total === 0) return 'no-accounts'
  return shown === 0 ? 'filtered' : null
}
