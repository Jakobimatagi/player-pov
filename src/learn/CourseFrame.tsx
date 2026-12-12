import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CHECKOUT_ENABLED } from '@/lib/checkout'
import { CoachLayout } from '../app/CoachLayout'
import { startCourseCheckout } from '../data/billing'
import type { TeamRole } from '../data/database.types'
import { unlockCall } from './courseView'

/**
 * Coaches get the coach nav; players and signed-out readers get the plain frame. While the
 * role is still loading (undefined) neither is drawn yet, so a coach's first paint is never
 * the plain header swapping to the sidebar.
 */
export function CourseFrame({
  role,
  account,
  title,
  eyebrow,
  back,
  children,
}: {
  role: TeamRole | null | undefined
  account: string
  title: ReactNode
  eyebrow?: ReactNode
  back?: { to: string; label: string }
  children: ReactNode
}) {
  if (role === undefined) return <p className="loading-line">Loading…</p>
  const staff = role === 'head_coach' || role === 'coach'
  return (
    <CoachLayout title={title} eyebrow={eyebrow} back={back} account={account} nav={staff} narrow>
      {children}
    </CoachLayout>
  )
}

/**
 * Shown in place of locked lessons: the price and a Buy button that opens Stripe Checkout.
 * The purchase is recorded by the webhook, never here.
 */
export function UnlockCard({
  signedIn,
  title = 'Unlock the full course',
  checkoutEnabled = CHECKOUT_ENABLED,
}: {
  signedIn: boolean
  title?: string
  checkoutEnabled?: boolean
}) {
  const call = unlockCall(signedIn, checkoutEnabled)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const buy = () => {
    setBusy(true)
    setError(null)
    startCourseCheckout().then(
      (url) => window.location.assign(url),
      (err: unknown) => {
        setBusy(false)
        setError(err instanceof Error ? err.message : 'Could not start checkout')
      },
    )
  }

  return (
    <section
      className="flex flex-col gap-4 rounded-xl border border-primary/30 bg-primary/10 p-5 sm:flex-row sm:items-center"
      data-testid="unlock-card"
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary/20 text-primary">
        <Lock className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{call.text}</p>
        {error != null && <p className="mt-2 text-sm text-destructive">{error}</p>}
      </div>
      {call.action.kind === 'sign-in' && (
        <Button asChild size="lg" className="shrink-0 px-4">
          <Link to={call.action.to}>{call.action.label}</Link>
        </Button>
      )}
      {call.action.kind === 'buy' && (
        <Button size="lg" className="shrink-0 px-4" onClick={buy} disabled={busy}>
          {busy ? 'Opening checkout…' : call.action.label}
        </Button>
      )}
      {call.action.kind === 'soon' && (
        <Button size="lg" variant="secondary" className="shrink-0 px-4" disabled>
          {call.action.label}
        </Button>
      )}
    </section>
  )
}
