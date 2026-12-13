import { describe, expect, it } from 'vitest'
import {
  coursePurchase,
  courseRefund,
  type StripeCheckoutSession,
} from '../supabase/functions/stripe-webhook/course'

const paid: StripeCheckoutSession = {
  id: 'cs_1',
  mode: 'payment',
  payment_status: 'paid',
  client_reference_id: 'user-from-ref',
  metadata: { product: 'football_iq', user_id: 'user-uuid' },
  payment_intent: 'pi_1',
  customer: { id: 'cus_1' },
  amount_total: 2900,
  currency: 'usd',
}

describe('stripe course purchase', () => {
  it('reads the buyer, payment and amount from a paid course checkout', () => {
    expect(coursePurchase(paid)).toEqual({
      user: 'user-uuid',
      product: 'football_iq',
      session: 'cs_1',
      paymentIntent: 'pi_1',
      customer: 'cus_1',
      amount: 2900,
      currency: 'usd',
    })
  })

  it('accepts the second course and the bundle', () => {
    for (const product of ['football_fundamentals', 'courses_bundle']) {
      expect(coursePurchase({ ...paid, metadata: { product, user_id: 'u' } })?.product).toBe(
        product,
      )
    }
  })

  it('falls back to client_reference_id for the buyer', () => {
    expect(coursePurchase({ ...paid, metadata: { product: 'football_iq' } })?.user).toBe(
      'user-from-ref',
    )
  })

  it('ignores unpaid checkouts, plan checkouts and other products', () => {
    expect(coursePurchase({ ...paid, payment_status: 'unpaid' })).toBeNull()
    expect(coursePurchase({ ...paid, mode: 'subscription' })).toBeNull()
    expect(coursePurchase({ ...paid, metadata: { product: 'other', user_id: 'u' } })).toBeNull()
    expect(coursePurchase({ ...paid, metadata: null })).toBeNull()
  })

  it('marks only full refunds', () => {
    expect(courseRefund({ refunded: true, payment_intent: 'pi_1' })).toBe('pi_1')
    expect(courseRefund({ refunded: true, payment_intent: { id: 'pi_2' } })).toBe('pi_2')
    expect(courseRefund({ refunded: false, payment_intent: 'pi_1' })).toBeNull()
  })
})
