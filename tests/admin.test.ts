import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { AdminBody } from '../src/admin/AdminPage'
import {
  barPercents,
  formatMoney,
  monthLabel,
  planName,
  productName,
  weekLabel,
  weeklyTotal,
  type AdminStats,
} from '../src/admin/adminView'
import {
  lastMonths,
  monthKey,
  summarize,
  yearlyAmount,
  type ChargeLike,
  type SubscriptionLike,
} from '../supabase/functions/admin-stats/money'

const NOW = Date.UTC(2026, 11, 13, 12) / 1000
const DAY = 24 * 60 * 60

const charge = (amount: number, daysAgo: number, extra: Partial<ChargeLike> = {}): ChargeLike => ({
  amount,
  amount_refunded: 0,
  created: NOW - daysAgo * DAY,
  currency: 'usd',
  paid: true,
  status: 'succeeded',
  ...extra,
})

const sub = (
  status: string,
  lookup: string,
  unit: number,
  interval = 'year',
): SubscriptionLike => ({
  status,
  items: {
    data: [
      {
        quantity: 1,
        price: {
          lookup_key: lookup,
          unit_amount: unit,
          currency: 'usd',
          recurring: { interval, interval_count: 1 },
        },
      },
    ],
  },
})

describe('admin money from Stripe', () => {
  it('lists the last twelve months oldest first', () => {
    const months = lastMonths(NOW, 12)
    expect(months).toHaveLength(12)
    expect(months[0]).toBe('2026-01')
    expect(months[11]).toBe('2026-12')
    expect(monthKey(NOW)).toBe('2026-12')
  })

  it('counts paid charges, nets out refunds and skips failed or foreign ones', () => {
    const money = summarize({
      charges: [
        charge(49900, 3),
        charge(2900, 10, { amount_refunded: 2900 }),
        charge(4500, 40),
        charge(89900, 400),
        charge(1000, 1, { status: 'failed', paid: false }),
        charge(1000, 1, { currency: 'eur' }),
      ],
      subscriptions: [],
      balance: { available: [{ amount: 1200, currency: 'usd' }], pending: [] },
      nowUnix: NOW,
    })
    expect(money.last30).toEqual({ gross: 52800, refunded: 2900, net: 49900, charges: 2 })
    expect(money.last365).toEqual({
      gross: 57300,
      refunded: 2900,
      net: 54400,
      charges: 3,
      refunds: 1,
    })
    expect(money.months.at(-1)).toEqual({
      month: '2026-12',
      gross: 52800,
      refunded: 2900,
      net: 49900,
    })
    expect(money.months.find((m) => m.month === '2026-11')?.net).toBe(4500)
    expect(money.balance).toEqual({ available: 1200, pending: 0 })
  })

  it('counts running plans and their yearly value', () => {
    const money = summarize({
      charges: [],
      subscriptions: [
        sub('active', 'team_yearly', 49900),
        sub('past_due', 'program_yearly', 89900),
        sub('canceled', 'team_yearly', 49900),
        sub('trialing', 'team_yearly', 49900),
      ],
      balance: { available: [], pending: [] },
      nowUnix: NOW,
    })
    expect(money.subscriptions).toEqual({
      active: 3,
      byPlan: { team_yearly: 2, program_yearly: 1 },
      arr: 49900 * 2 + 89900,
    })
  })

  it('turns a monthly price into a year', () => {
    const item = sub('active', 'x', 1000, 'month').items.data[0]!
    expect(yearlyAmount(item)).toBe(12000)
  })
})

describe('admin view helpers', () => {
  it('formats money, labels and bars', () => {
    expect(formatMoney(49900)).toBe('$499')
    expect(formatMoney(4550)).toBe('$45.50')
    expect(weekLabel('2026-12-07')).toBe('Dec 7')
    expect(monthLabel('2027-01')).toBe('Jan 2027')
    expect(monthLabel('2026-12')).toBe('Dec')
    expect(barPercents([0, 5, 10])).toEqual([0, 50, 100])
    expect(barPercents([0, 0])).toEqual([0, 0])
    expect(productName('courses_bundle')).toBe('Both courses')
    expect(planName('program_yearly')).toBe('Program')
    expect(
      weeklyTotal(
        [
          { week: '2026-12-07', signups: 2, teams: 1, plays: 3 },
          { week: '2026-11-30', signups: 1, teams: 0, plays: 0 },
        ],
        'signups',
      ),
    ).toBe(3)
  })
})

const stats: AdminStats = {
  overview: {
    generated_at: '2026-12-13T12:00:00Z',
    totals: {
      users: 4,
      users_30d: 2,
      head_coaches: 3,
      coaches: 0,
      players: 1,
      teams: 3,
      plays: 3,
      published_plays: 1,
    },
    weekly: [
      { week: '2026-11-30', signups: 0, teams: 0, plays: 0 },
      { week: '2026-12-07', signups: 2, teams: 1, plays: 1 },
    ],
    plans: { team: 3 },
    manual_plans: 3,
    courses: [{ product: 'football_iq', sold: 2, refunded: 1, amount: 2900 }],
  },
  money: {
    currency: 'usd',
    last30: { gross: 2900, refunded: 0, net: 2900, charges: 1 },
    last365: { gross: 5800, refunded: 2900, net: 2900, charges: 2, refunds: 1 },
    months: [{ month: '2026-12', gross: 2900, refunded: 0, net: 2900 }],
    subscriptions: { active: 0, byPlan: {}, arr: 0 },
    balance: { available: 0, pending: 2900 },
    capped: false,
    livemode: true,
  },
}

describe('admin page', () => {
  it('shows money, growth and the traffic link', () => {
    const html = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(AdminBody, { stats })),
    )
    expect(html).toContain('Money')
    expect(html).toContain('Growth')
    expect(html).toContain('Traffic')
    expect(html).toContain('1 sold · $29 · 1 refunded')
    expect(html).toContain('No running subscriptions yet.')
    expect(html).toContain('Plays drawn per week (1 in 2 weeks)')
    expect(html).toContain('/scheme-hq/analytics')
    expect(html).not.toContain('test mode')
  })

  it('warns when Stripe is in test mode', () => {
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(AdminBody, {
          stats: { ...stats, money: { ...stats.money, livemode: false } },
        }),
      ),
    )
    expect(html).toContain('Stripe is in test mode')
  })

  it('keeps Stripe and the admin list out of the browser code', () => {
    const page = readFileSync(new URL('../src/admin/AdminPage.tsx', import.meta.url), 'utf8')
    const data = readFileSync(new URL('../src/data/admin.ts', import.meta.url), 'utf8')
    for (const src of [page, data]) {
      expect(src).not.toMatch(/STRIPE_SECRET|sk_live|sk_test|service_role|@gmail/i)
    }
    const migration = readFileSync(
      new URL('../supabase/migrations/20261220000000_admin.sql', import.meta.url),
      'utf8',
    )
    expect(migration).not.toMatch(/insert into app\.admins \(user_id\) values/)
  })

  it('loads Vercel Web Analytics on both pages', () => {
    for (const path of ['../index.html', '../daily/index.html']) {
      const html = readFileSync(new URL(path, import.meta.url), 'utf8')
      expect(html).toContain('/_vercel/insights/script.js')
    }
  })
})
