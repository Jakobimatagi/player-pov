// Numbers for the owner's /admin page.
//
//   POST {} → { overview, money }
//
// overview comes from public.admin_overview(), called as the signed-in user, so the database
// decides who is an admin (app.admins) and refuses everyone else with 42501, which this
// function answers with 403 before it asks Stripe for anything. money is read from Stripe
// with the secret key, which never leaves this function: charges over the last year,
// running subscriptions and the balance. The function only reads; it changes nothing.
//
// Secrets: STRIPE_SECRET_KEY, APP_URL (already set for billing). SUPABASE_URL and
// SUPABASE_ANON_KEY are provided. No service-role key is used.
import Stripe from 'npm:stripe@18.5.0'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.81.1'
import { summarize, type ChargeLike, type SubscriptionLike } from './money.ts'

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY') ?? '', {
  httpClient: Stripe.createFetchHttpClient(),
})
const APP_URL = (Deno.env.get('APP_URL') ?? '').replace(/\/$/, '')

/** Enough for a year of pilot sales; the page says when the cap was reached. */
const MAX_CHARGES = 2000
const MAX_SUBSCRIPTIONS = 1000

const ORIGINS = new Set(
  [
    APP_URL,
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    ...(Deno.env.get('ALLOWED_ORIGINS') ?? '').split(','),
  ]
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean),
)

function corsFor(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  if (!ORIGINS.has(origin)) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

async function handle(req: Request) {
  const user = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_ANON_KEY') ?? '',
    {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    },
  )
  const { data: auth } = await user.auth.getUser()
  if (auth.user == null) throw new HttpError(401, 'Sign in required')

  const { data: overview, error } = await user.rpc('admin_overview', { p_weeks: 12 })
  if (error) {
    if (error.code === '42501') throw new HttpError(403, 'Admins only')
    throw new HttpError(500, 'Could not load the overview')
  }

  const nowUnix = Math.floor(Date.now() / 1000)
  const charges: ChargeLike[] = []
  for await (const c of stripe.charges.list({
    created: { gte: nowUnix - 365 * 24 * 60 * 60 },
    limit: 100,
  })) {
    charges.push(c)
    if (charges.length >= MAX_CHARGES) break
  }
  const subscriptions: SubscriptionLike[] = []
  for await (const s of stripe.subscriptions.list({ status: 'all', limit: 100 })) {
    subscriptions.push(s as unknown as SubscriptionLike)
    if (subscriptions.length >= MAX_SUBSCRIPTIONS) break
  }
  const balance = await stripe.balance.retrieve()

  return {
    overview,
    money: {
      ...summarize({ charges, subscriptions, balance, nowUnix }),
      capped: charges.length >= MAX_CHARGES || subscriptions.length >= MAX_SUBSCRIPTIONS,
      livemode: balance.livemode,
    },
  }
}

Deno.serve(async (req) => {
  const cors = corsFor(req)
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (req.method !== 'POST')
    return new Response('Method not allowed', { status: 405, headers: cors })
  try {
    return Response.json(await handle(req), {
      headers: { ...cors, 'Cache-Control': 'no-store' },
    })
  } catch (e) {
    if (e instanceof HttpError) {
      return Response.json({ error: e.message }, { status: e.status, headers: cors })
    }
    console.error('admin-stats failed', e)
    return Response.json({ error: 'Admin numbers are unavailable' }, { status: 502, headers: cors })
  }
})
