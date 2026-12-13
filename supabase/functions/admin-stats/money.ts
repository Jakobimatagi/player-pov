// Turns Stripe charges, subscriptions and balance into the admin page's money numbers.
// No Deno or Stripe imports, so the unit tests run it directly.

/** The charge fields the totals read. Amounts are in the currency's smallest unit (cents). */
export type ChargeLike = {
  amount: number
  amount_refunded: number
  created: number
  currency: string
  paid: boolean
  status: string
}

export type SubscriptionLike = {
  status: string
  items: {
    data: {
      quantity?: number | null
      price: {
        lookup_key: string | null
        unit_amount: number | null
        currency: string
        recurring: { interval: string; interval_count: number } | null
      }
    }[]
  }
}

export type BalanceLike = {
  available: { amount: number; currency: string }[]
  pending: { amount: number; currency: string }[]
}

export type MonthTotal = { month: string; gross: number; refunded: number; net: number }

export type Money = {
  currency: string
  last30: { gross: number; refunded: number; net: number; charges: number }
  last365: { gross: number; refunded: number; net: number; charges: number; refunds: number }
  months: MonthTotal[]
  subscriptions: { active: number; byPlan: Record<string, number>; arr: number }
  balance: { available: number; pending: number }
}

/** Subscriptions that still pay, the same set the billing function treats as running. */
export const RUNNING = new Set(['active', 'trialing', 'past_due'])

const DAY = 24 * 60 * 60

/** "2026-12" for a Unix time, in UTC. */
export function monthKey(unix: number): string {
  return new Date(unix * 1000).toISOString().slice(0, 7)
}

/** The last `count` months, oldest first, ending with the month of `nowUnix`. */
export function lastMonths(nowUnix: number, count: number): string[] {
  const now = new Date(nowUnix * 1000)
  const out: string[] = []
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
    out.push(d.toISOString().slice(0, 7))
  }
  return out
}

/** A plan's yearly value: a monthly price counts 12 times, a two-year price half. */
export function yearlyAmount(item: SubscriptionLike['items']['data'][number]): number {
  const unit = item.price.unit_amount ?? 0
  const qty = item.quantity ?? 1
  const recurring = item.price.recurring
  if (recurring == null) return 0
  const n = Math.max(recurring.interval_count, 1)
  const perYear: Record<string, number> = { day: 365, week: 52, month: 12, year: 1 }
  return Math.round((unit * qty * (perYear[recurring.interval] ?? 0)) / n)
}

export function summarize(input: {
  charges: ChargeLike[]
  subscriptions: SubscriptionLike[]
  balance: BalanceLike
  nowUnix: number
  currency?: string
}): Money {
  const currency = input.currency ?? 'usd'
  const months = lastMonths(input.nowUnix, 12)
  const byMonth = new Map(months.map((m) => [m, { gross: 0, refunded: 0 }]))
  const last30 = { gross: 0, refunded: 0, net: 0, charges: 0 }
  const last365 = { gross: 0, refunded: 0, net: 0, charges: 0, refunds: 0 }

  for (const c of input.charges) {
    if (!c.paid || c.status !== 'succeeded' || c.currency !== currency) continue
    if (c.created < input.nowUnix - 365 * DAY) continue
    last365.gross += c.amount
    last365.refunded += c.amount_refunded
    last365.charges += 1
    if (c.amount_refunded > 0) last365.refunds += 1
    if (c.created >= input.nowUnix - 30 * DAY) {
      last30.gross += c.amount
      last30.refunded += c.amount_refunded
      last30.charges += 1
    }
    const bucket = byMonth.get(monthKey(c.created))
    if (bucket != null) {
      bucket.gross += c.amount
      bucket.refunded += c.amount_refunded
    }
  }
  last30.net = last30.gross - last30.refunded
  last365.net = last365.gross - last365.refunded

  const byPlan: Record<string, number> = {}
  let active = 0
  let arr = 0
  for (const s of input.subscriptions) {
    if (!RUNNING.has(s.status)) continue
    active += 1
    for (const item of s.items.data) {
      if (item.price.currency !== currency) continue
      const key = item.price.lookup_key ?? 'other'
      byPlan[key] = (byPlan[key] ?? 0) + (item.quantity ?? 1)
      arr += yearlyAmount(item)
    }
  }

  const sum = (rows: { amount: number; currency: string }[]) =>
    rows.filter((r) => r.currency === currency).reduce((n, r) => n + r.amount, 0)

  return {
    currency,
    last30,
    last365,
    months: months.map((month) => {
      const b = byMonth.get(month) ?? { gross: 0, refunded: 0 }
      return { month, gross: b.gross, refunded: b.refunded, net: b.gross - b.refunded }
    }),
    subscriptions: { active, byPlan, arr },
    balance: { available: sum(input.balance.available), pending: sum(input.balance.pending) },
  }
}
