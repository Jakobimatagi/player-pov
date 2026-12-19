import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CHECKOUT_ENABLED } from '@/lib/checkout'
import { CoachLayout } from '../app/CoachLayout'
import { startCourseCheckout, type CourseProduct } from '../data/billing'
import type { TeamRole } from '../data/database.types'
import type { CatalogCourse } from './catalog'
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
 * Shown in place of locked lessons: the price and Buy buttons (this course, or both) that open
 * Stripe Checkout. The purchase is recorded by the webhook, never here.
 */
export function UnlockCard({
  course,
  signedIn,
  offerBundle = true,
  title = 'Unlock the full course',
  checkoutEnabled = CHECKOUT_ENABLED,
}: {
  course: CatalogCourse
  signedIn: boolean
  /** False when the reader already has another course. */
  offerBundle?: boolean
  title?: string
  checkoutEnabled?: boolean
}) {
  const call = unlockCall(course, signedIn, checkoutEnabled, offerBundle)
  const [busy, setBusy] = useState<CourseProduct | null>(null)
  const [error, setError] = useState<string | null>(null)

  const buy = (product: CourseProduct) => {
    setBusy(product)
    setError(null)
    startCourseCheckout(product, course.id).then(
      (url) => window.location.assign(url),
      (err: unknown) => {
        setBusy(null)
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
        {call.action.kind === 'buy' && (
          <p className="mt-1 text-xs text-muted-foreground">
            By buying, you agree to the{' '}
            <Link to="/terms" className="underline hover:text-foreground">
              Terms of Service
            </Link>
            .
          </p>
        )}
        {error != null && <p className="mt-2 text-sm text-destructive">{error}</p>}
      </div>
      {call.action.kind === 'sign-in' && (
        <Button asChild size="lg" className="shrink-0 px-4">
          <Link to={call.action.to}>{call.action.label}</Link>
        </Button>
      )}
      {call.action.kind === 'buy' && (
        <div className="flex shrink-0 flex-col gap-2">
          <Button
            size="lg"
            className="px-4"
            onClick={() => buy(course.product)}
            disabled={busy != null}
          >
            {busy === course.product ? 'Opening checkout…' : call.action.label}
          </Button>
          {call.action.bundleLabel != null && (
            <Button
              size="lg"
              variant="secondary"
              className="px-4"
              onClick={() => buy('courses_bundle')}
              disabled={busy != null}
            >
              {busy === 'courses_bundle' ? 'Opening checkout…' : call.action.bundleLabel}
            </Button>
          )}
        </div>
      )}
      {call.action.kind === 'soon' && (
        <Button size="lg" variant="secondary" className="shrink-0 px-4" disabled>
          {call.action.label}
        </Button>
      )}
    </section>
  )
}
