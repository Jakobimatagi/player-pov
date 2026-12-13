// Stripe webhook (issue #63, step 2). Stripe calls this, not the browser, so it runs with
// verify_jwt = false (supabase/config.toml) and proves the caller by the Stripe signature.
//
// Every subscription event carries the whole subscription, so the handler writes that
// state rather than replaying a change. public.billing_apply_subscription records the
// event id (a retry is a no-op) and skips events older than the last one applied.
// A database error returns 500 so Stripe retries.
//
// Course purchases: checkout.session.completed (and async_payment_succeeded) for a paid
// course or bundle checkout records the buyer through public.course_apply_purchase. A full
// refund (charge.refunded) takes access away through public.course_apply_refund. Charges
// that are not for the course match no purchase and change nothing.
//
// Secrets: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET. SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY are provided.
import Stripe from 'npm:stripe@18.5.0'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.81.1'
import { SUBSCRIPTION_EVENTS, subscriptionState, type StripeSubscription } from './subscription.ts'
import {
  COURSE_EVENTS,
  coursePurchase,
  courseRefund,
  type StripeCharge,
  type StripeCheckoutSession,
} from './course.ts'

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY') ?? '', {
  httpClient: Stripe.createFetchHttpClient(),
})
const cryptoProvider = Stripe.createSubtleCryptoProvider()

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const signature = req.headers.get('Stripe-Signature')
  if (signature == null) return Response.json({ error: 'Missing signature' }, { status: 400 })

  const payload = await req.text()
  let event: Stripe.Event
  try {
    event = await stripe.webhooks.constructEventAsync(
      payload,
      signature,
      Deno.env.get('STRIPE_WEBHOOK_SECRET') ?? '',
      undefined,
      cryptoProvider,
    )
  } catch {
    return Response.json({ error: 'Bad signature' }, { status: 400 })
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  )

  if (COURSE_EVENTS.has(event.type)) {
    const purchase = coursePurchase(event.data.object as unknown as StripeCheckoutSession)
    if (purchase == null) return Response.json({ result: 'not_course' })
    const { data, error } = await admin.rpc('course_apply_purchase', {
      p_event_id: event.id,
      p_event_type: event.type,
      p_user: purchase.user,
      p_product: purchase.product,
      p_session: purchase.session,
      p_payment_intent: purchase.paymentIntent,
      p_customer: purchase.customer,
      p_amount: purchase.amount,
      p_currency: purchase.currency,
    })
    if (error) {
      console.error('course_apply_purchase failed', event.id, error.message)
      return Response.json({ error: 'Could not apply event' }, { status: 500 })
    }
    return Response.json({ result: data })
  }

  if (event.type === 'charge.refunded') {
    const paymentIntent = courseRefund(event.data.object as unknown as StripeCharge)
    if (paymentIntent == null) return Response.json({ result: 'partial_refund' })
    const { data, error } = await admin.rpc('course_apply_refund', {
      p_event_id: event.id,
      p_event_type: event.type,
      p_payment_intent: paymentIntent,
    })
    if (error) {
      console.error('course_apply_refund failed', event.id, error.message)
      return Response.json({ error: 'Could not apply event' }, { status: 500 })
    }
    return Response.json({ result: data })
  }

  if (!SUBSCRIPTION_EVENTS.has(event.type)) return Response.json({ result: 'ignored' })
  const state = subscriptionState(event.data.object as unknown as StripeSubscription)
  if (state == null) return Response.json({ result: 'no_plan' })

  const { data, error } = await admin.rpc('billing_apply_subscription', {
    p_event_id: event.id,
    p_event_type: event.type,
    p_event_at: new Date(event.created * 1000).toISOString(),
    p_account: state.account,
    p_customer: state.customer,
    p_subscription: state.subscription,
    p_plan: state.plan,
    p_status: state.status,
    p_period_end: state.periodEnd,
  })
  if (error) {
    console.error('billing_apply_subscription failed', event.id, error.message)
    return Response.json({ error: 'Could not apply event' }, { status: 500 })
  }
  return Response.json({ result: data })
})
