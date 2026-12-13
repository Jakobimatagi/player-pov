import { supabase } from './supabase'

export type PlanId = 'starter' | 'team' | 'program'
export type PaidPlan = Exclude<PlanId, 'starter'>

/** What the billing page shows. Payment fields are null unless the caller is the head coach. */
export interface TeamBilling {
  plan: PlanId
  limits: { coaches: number | null; players: number | null; plays: number | null }
  usage: { coaches: number; players: number; plays: number }
  isHeadCoach: boolean
  status: string | null
  renewsAt: string | null
  pastDueSince: string | null
  hasCustomer: boolean
  /** A plan set by hand (grandfathered team, school invoice), until this time. */
  manualUntil: string | null
}

function client() {
  if (supabase == null) throw new Error('supabase is not configured')
  return supabase
}

/** Null when the caller is not staff on the team. */
export async function getTeamBilling(teamId: string): Promise<TeamBilling | null> {
  const { data, error } = await client().rpc('team_billing', { p_team: teamId })
  if (error) throw new Error(error.message)
  const row = data?.[0]
  if (row == null) return null
  return {
    plan: row.plan,
    limits: { coaches: row.max_coaches, players: row.max_players, plays: row.max_plays },
    usage: {
      coaches: row.coaches,
      players: row.players,
      plays: row.plays,
    },
    isHeadCoach: row.is_head_coach,
    status: row.status,
    renewsAt: row.renews_at,
    pastDueSince: row.past_due_since,
    hasCustomer: row.has_customer === true,
    manualUntil: row.manual_until,
  }
}

async function callBilling(body: Record<string, unknown>): Promise<string> {
  const { data, error } = await client().functions.invoke('billing', { body })
  if (error) {
    const context = (error as { context?: Response }).context
    const detail = context ? await context.json().catch(() => null) : null
    throw new Error((detail as { error?: string } | null)?.error ?? error.message)
  }
  return (data as { url: string }).url
}

/** A Stripe Checkout URL for the plan. Head coach only. */
export function startCheckout(teamId: string, plan: PaidPlan): Promise<string> {
  return callBilling({ action: 'checkout', teamId, plan })
}

/** What a course checkout sells: one course (its id with underscores), or both courses. */
export type CourseProduct = 'football_iq' | 'football_fundamentals' | 'courses_bundle'

/**
 * A Stripe Checkout URL to buy a course, or the bundle, for the signed-in user. Stripe sends
 * them back to `course`'s page.
 */
export function startCourseCheckout(product: CourseProduct, course: string): Promise<string> {
  return callBilling({ action: 'course_checkout', product, course })
}

/** A Stripe customer portal URL (card, cancel, receipts). Head coach only. */
export function openBillingPortal(teamId: string): Promise<string> {
  return callBilling({ action: 'portal', teamId })
}
