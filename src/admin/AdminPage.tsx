import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Navigate } from 'react-router'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CoachLayout } from '../app/CoachLayout'
import { NotFoundPage } from '../app/NotFoundPage'
import { getAuthSnap, startAuth, subscribeAuth } from '../auth/session'
import { getAdminStats, isAdmin } from '../data/admin'
import { supabase } from '../data/supabase'
import {
  VERCEL_ANALYTICS_URL,
  barPercents,
  formatCount,
  formatMoney,
  monthLabel,
  planName,
  productName,
  weekLabel,
  weeklyTotal,
  type AdminStats,
  type WeekRow,
} from './adminView'

type Gate = 'checking' | 'admin' | 'denied'
type Load =
  { status: 'loading' } | { status: 'error'; text: string } | { status: 'ready'; stats: AdminStats }

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback)

/**
 * /admin: the owner's view of Scheme HQ. Money from Stripe, growth from the database, and a
 * link to Vercel Web Analytics for traffic. Anyone not in app.admins gets "Page not found",
 * and the admin-stats function refuses them again on the server.
 */
export function AdminPage() {
  const snap = useSyncExternalStore(subscribeAuth, getAuthSnap, getAuthSnap)
  const userId = snap.session?.user.id ?? null
  const [gate, setGate] = useState<{ user: string | null; gate: Gate }>({
    user: null,
    gate: 'checking',
  })
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    startAuth()
  }, [])

  useEffect(() => {
    if (userId == null) return
    let live = true
    isAdmin().then(
      (yes) => {
        if (live) setGate({ user: userId, gate: yes ? 'admin' : 'denied' })
      },
      () => {
        if (live) setGate({ user: userId, gate: 'denied' })
      },
    )
    return () => {
      live = false
    }
  }, [userId])

  const allowed = gate.user === userId && gate.gate === 'admin'

  useEffect(() => {
    if (!allowed) return
    let live = true
    getAdminStats().then(
      (stats) => {
        if (live) setLoad({ status: 'ready', stats })
      },
      (err: unknown) => {
        if (live) setLoad({ status: 'error', text: message(err, 'Could not load the numbers') })
      },
    )
    return () => {
      live = false
    }
  }, [allowed, refresh])

  if (supabase == null) return <NotFoundPage />
  if (snap.ready && snap.session == null) return <Navigate to="/login?next=/admin" replace />
  if (gate.user === userId && gate.gate === 'denied') return <NotFoundPage />
  if (!allowed) {
    return (
      <p className="p-6 text-muted-foreground" data-testid="admin-checking">
        Loading…
      </p>
    )
  }

  return (
    <CoachLayout
      title="Admin"
      eyebrow="Scheme HQ"
      account={snap.session?.user.email ?? 'Account'}
      nav={false}
      wide
      actions={
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setLoad({ status: 'loading' })
            setRefresh((n) => n + 1)
          }}
        >
          <RefreshCw aria-hidden />
          Refresh
        </Button>
      }
    >
      {load.status === 'loading' ? <p className="text-muted-foreground">Loading…</p> : null}
      {load.status === 'error' ? (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive"
        >
          {load.text}
        </p>
      ) : null}
      {load.status === 'ready' ? <AdminBody stats={load.stats} /> : null}
    </CoachLayout>
  )
}

export function AdminBody({ stats }: { stats: AdminStats }) {
  const { overview, money } = stats
  const cur = money.currency
  const t = overview.totals
  const paidTeams = (overview.plans.team ?? 0) + (overview.plans.program ?? 0)
  return (
    <div className="grid gap-8" data-testid="admin-body">
      {!money.livemode ? (
        <p role="status" className="rounded-lg border bg-card p-3 text-sm">
          Stripe is in test mode, so the money below is test data.
        </p>
      ) : null}

      <Section title="Money" note="From Stripe, in UTC months.">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat
            label="Last 30 days"
            value={formatMoney(money.last30.net, cur)}
            sub={`${formatCount(money.last30.charges)} payments`}
          />
          <Stat
            label="Last 12 months"
            value={formatMoney(money.last365.net, cur)}
            sub={`${formatMoney(money.last365.gross, cur)} before refunds`}
          />
          <Stat
            label="Yearly plan revenue"
            value={formatMoney(money.subscriptions.arr, cur)}
            sub={`${formatCount(money.subscriptions.active)} running subscriptions`}
          />
          <Stat
            label="Refunds, 12 months"
            value={formatMoney(money.last365.refunded, cur)}
            sub={`${formatCount(money.last365.refunds)} payments refunded`}
          />
        </div>
        <Bars
          label="Revenue by month, after refunds"
          values={money.months.map((m) => m.net)}
          labels={money.months.map((m) => monthLabel(m.month))}
          format={(n) => formatMoney(n, cur)}
        />
        <div className="grid gap-3 md:grid-cols-2">
          <Panel title="Plans in Stripe">
            {Object.keys(money.subscriptions.byPlan).length === 0 ? (
              <p className="text-sm text-muted-foreground">No running subscriptions yet.</p>
            ) : (
              <Rows
                rows={Object.entries(money.subscriptions.byPlan).map(([key, n]) => [
                  planName(key),
                  formatCount(n),
                ])}
              />
            )}
          </Panel>
          <Panel title="Course sales">
            {overview.courses.length === 0 ? (
              <p className="text-sm text-muted-foreground">No course sales yet.</p>
            ) : (
              <Rows
                rows={overview.courses.map((c) => [
                  productName(c.product),
                  `${formatCount(c.sold - c.refunded)} sold · ${formatMoney(c.amount, cur)}${
                    c.refunded > 0 ? ` · ${formatCount(c.refunded)} refunded` : ''
                  }`,
                ])}
              />
            )}
          </Panel>
        </div>
        <p className="text-sm text-muted-foreground">
          Stripe balance: {formatMoney(money.balance.available, cur)} available,{' '}
          {formatMoney(money.balance.pending, cur)} on the way.
          {money.capped ? ' Only the most recent 2,000 payments are counted.' : ''}
        </p>
      </Section>

      <Section title="Growth" note="From the database. Weeks start on Monday, UTC.">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat
            label="Accounts"
            value={formatCount(t.users)}
            sub={`${formatCount(t.users_30d)} in the last 30 days`}
          />
          <Stat
            label="Teams"
            value={formatCount(t.teams)}
            sub={`${formatCount(paidTeams)} on a paid plan`}
          />
          <Stat
            label="Coaches and players"
            value={formatCount(t.head_coaches + t.coaches + t.players)}
            sub={`${formatCount(t.head_coaches + t.coaches)} coaches, ${formatCount(t.players)} players`}
          />
          <Stat
            label="Plays"
            value={formatCount(t.plays)}
            sub={`${formatCount(t.published_plays)} published`}
          />
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          <WeekBars rows={overview.weekly} column="signups" label="New accounts per week" />
          <WeekBars rows={overview.weekly} column="teams" label="New teams per week" />
          <WeekBars rows={overview.weekly} column="plays" label="Plays drawn per week" />
        </div>
        <p className="text-sm text-muted-foreground">
          Teams by plan: {formatCount(overview.plans.starter ?? 0)} Starter,{' '}
          {formatCount(overview.plans.team ?? 0)} Team, {formatCount(overview.plans.program ?? 0)}{' '}
          Program. {formatCount(overview.manual_plans)} paid plans are set by hand with no Stripe
          subscription.
        </p>
      </Section>

      <Section title="Traffic" note="Visitors, top pages and where they came from.">
        <Panel title="Vercel Web Analytics">
          <p className="text-sm text-muted-foreground">
            Visits are counted by Vercel without cookies. Open the dashboard for visitors, top
            pages, referrers and countries.
          </p>
          <div>
            <Button asChild variant="outline" size="sm">
              <a href={VERCEL_ANALYTICS_URL} target="_blank" rel="noreferrer">
                Open Vercel Analytics
                <ExternalLink aria-hidden />
              </a>
            </Button>
          </div>
        </Panel>
      </Section>
    </div>
  )
}

function Section({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="grid gap-4">
      <div>
        <h2 className="text-xl font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{note}</p>
      </div>
      {children}
    </section>
  )
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="grid gap-1 rounded-xl border bg-card p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{sub}</p>
    </div>
  )
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid content-start gap-3 rounded-xl border bg-card p-4">
      <h3 className="font-medium">{title}</h3>
      {children}
    </div>
  )
}

function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="grid gap-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-3">
          <dt>{k}</dt>
          <dd className="text-right tabular-nums text-muted-foreground">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

function WeekBars({
  rows,
  column,
  label,
}: {
  rows: WeekRow[]
  column: 'signups' | 'teams' | 'plays'
  label: string
}) {
  return (
    <Bars
      label={`${label} (${formatCount(weeklyTotal(rows, column))} in ${rows.length} weeks)`}
      values={rows.map((r) => r[column])}
      labels={rows.map((r) => weekLabel(r.week))}
      format={formatCount}
    />
  )
}

/** A plain bar chart: one bar per period, the value in its tooltip and screen-reader label. */
function Bars({
  label,
  values,
  labels,
  format,
}: {
  label: string
  values: number[]
  labels: string[]
  format: (n: number) => string
}) {
  const heights = barPercents(values)
  return (
    <figure className="grid gap-2 rounded-xl border bg-card p-4">
      <figcaption className="text-sm font-medium">{label}</figcaption>
      <ol className="flex h-32 items-end gap-1" aria-label={label}>
        {values.map((v, i) => (
          <li
            key={labels[i]}
            className="flex h-full flex-1 flex-col justify-end"
            title={`${labels[i]}: ${format(v)}`}
            aria-label={`${labels[i]}: ${format(v)}`}
          >
            <span
              className="block rounded-t bg-primary"
              style={{ height: `${Math.max(heights[i] ?? 0, v > 0 ? 3 : 0)}%` }}
            />
          </li>
        ))}
      </ol>
      <div className="flex justify-between text-xs text-muted-foreground" aria-hidden>
        <span>{labels[0]}</span>
        <span>{labels[labels.length - 1]}</span>
      </div>
    </figure>
  )
}
