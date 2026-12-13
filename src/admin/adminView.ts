// Types and formatting for the owner's /admin page. No React, so the tests run it directly.

export type WeekRow = { week: string; signups: number; teams: number; plays: number }

export type Overview = {
  generated_at: string
  totals: {
    users: number
    users_30d: number
    head_coaches: number
    coaches: number
    players: number
    teams: number
    plays: number
    published_plays: number
  }
  weekly: WeekRow[]
  /** Teams per plan, as the app sees each team's plan right now. */
  plans: Partial<Record<'starter' | 'team' | 'program', number>>
  manual_plans: number
  courses: { product: string; sold: number; refunded: number; amount: number }[]
}

export type MonthTotal = { month: string; gross: number; refunded: number; net: number }

export type Money = {
  currency: string
  last30: { gross: number; refunded: number; net: number; charges: number }
  last365: { gross: number; refunded: number; net: number; charges: number; refunds: number }
  months: MonthTotal[]
  subscriptions: { active: number; byPlan: Record<string, number>; arr: number }
  balance: { available: number; pending: number }
  capped: boolean
  livemode: boolean
}

export type AdminStats = { overview: Overview; money: Money }

/** "$1,234" (or "$12.50" when there are cents) from an amount in cents. */
export function formatMoney(cents: number, currency = 'usd'): string {
  const whole = cents % 100 === 0
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency.toUpperCase(),
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100)
}

export function formatCount(n: number): string {
  return new Intl.NumberFormat('en-US').format(n)
}

/** "Dec 7" for a week starting on that Monday. */
export function weekLabel(isoDate: string): string {
  const d = new Date(`${isoDate.slice(0, 10)}T12:00:00Z`)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

/** "Dec" (and the year when it is January, so the axis shows where a year starts). */
export function monthLabel(month: string): string {
  const d = new Date(`${month}-15T12:00:00Z`)
  const name = d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })
  return d.getUTCMonth() === 0 ? `${name} ${d.getUTCFullYear()}` : name
}

const PRODUCT_NAMES: Record<string, string> = {
  football_iq: 'Football IQ',
  football_fundamentals: 'Football Fundamentals',
  courses_bundle: 'Both courses',
}

export function productName(product: string): string {
  return PRODUCT_NAMES[product] ?? product
}

const PLAN_KEYS: Record<string, string> = {
  team_yearly: 'Team',
  program_yearly: 'Program',
}

export function planName(lookupKey: string): string {
  return PLAN_KEYS[lookupKey] ?? lookupKey
}

/** Bar heights as a share of the tallest bar (0 to 100). All zero when nothing happened. */
export function barPercents(values: readonly number[]): number[] {
  const max = Math.max(0, ...values)
  if (max === 0) return values.map(() => 0)
  return values.map((v) => Math.round((Math.max(v, 0) / max) * 100))
}

/** Sum of one column across the weeks shown. */
export function weeklyTotal(rows: readonly WeekRow[], key: 'signups' | 'teams' | 'plays'): number {
  return rows.reduce((n, r) => n + r[key], 0)
}

/** The Vercel project's Web Analytics page (visitors, top pages, referrers, countries). */
export const VERCEL_ANALYTICS_URL = 'https://vercel.com/jakobimatagis-projects/scheme-hq/analytics'
