// Turns Stripe Checkout sessions and charges into the course purchase writes.
// No Deno or Stripe imports, so the unit tests run it directly.

/** metadata.product on a course checkout: one course, or the bundle of every course. */
export const COURSE_PRODUCTS: ReadonlySet<string> = new Set([
  'football_iq',
  'football_fundamentals',
  'courses_bundle',
])

/** Checkout events that can complete a course purchase (cards now, bank debits later). */
export const COURSE_EVENTS: ReadonlySet<string> = new Set([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
])

export type CoursePurchase = {
  user: string
  product: string
  session: string
  paymentIntent: string | null
  customer: string | null
  amount: number | null
  currency: string | null
}

export type StripeCheckoutSession = {
  id: string
  mode: string
  payment_status: string
  client_reference_id?: string | null
  metadata?: Record<string, string> | null
  payment_intent?: string | { id: string } | null
  customer?: string | { id: string } | null
  amount_total?: number | null
  currency?: string | null
}

const idOf = (v: string | { id: string } | null | undefined) =>
  v == null ? null : typeof v === 'string' ? v : v.id

/** Null unless this is a paid checkout for a course (not a plan checkout or an unpaid bank debit). */
export function coursePurchase(session: StripeCheckoutSession): CoursePurchase | null {
  const product = session.metadata?.product
  if (session.mode !== 'payment' || product == null || !COURSE_PRODUCTS.has(product)) return null
  if (session.payment_status !== 'paid') return null
  const user = session.metadata?.user_id ?? session.client_reference_id ?? null
  if (user == null) return null
  return {
    user,
    product,
    session: session.id,
    paymentIntent: idOf(session.payment_intent),
    customer: idOf(session.customer),
    amount: session.amount_total ?? null,
    currency: session.currency ?? null,
  }
}

export type StripeCharge = {
  refunded: boolean
  payment_intent?: string | { id: string } | null
  metadata?: Record<string, string> | null
}

/** The payment intent to mark refunded, or null for a partial refund or another product. */
export function courseRefund(charge: StripeCharge): string | null {
  if (!charge.refunded) return null
  return idOf(charge.payment_intent)
}
