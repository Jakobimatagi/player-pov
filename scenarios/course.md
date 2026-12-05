# Football IQ course

An original course on football fundamentals at `/learn`, written for high school players
and coaches. Module 1 is free. The rest is a **one-time $29 purchase per person**, separate
from team subscriptions: a player, parent or coach buys it for their own account, on any
team plan or no team at all. Team and Program plans do not include it.

## Where the content lives

- `course/football-iq/outline.json`: modules and lessons in order (slug, title, summary,
  minutes, `free`). A lesson listed here without a `<slug>.md` shows as "Coming soon".
- `course/football-iq/<slug>.md`: one lesson, in the Markdown subset described in
  `src/learn/markdown.ts`. Every lesson ends with `## Check yourself` and `Q:` / `A:` pairs.
- `node scripts/build-course.mjs` writes a new `supabase/migrations/<ts>_course_content.sql`
  holding the whole course. `npm test` fails while that migration is stale.

## Who can read what

The paywall is in the database (`supabase/migrations/20261215000000_course.sql`, checked by
`supabase/tests/course.test.sql`):

- Anyone, signed in or not, reads the outline (`course_lessons`) and free lesson text.
- Locked lesson text (`course_lesson_bodies`) is readable only by a user with a
  `course_purchases` row that has not been refunded.
- `course_purchases` is written only by the `stripe-webhook` function (service role).
- `course_progress` holds finished lessons, one row per user and lesson.

## How a purchase works

1. A signed-in reader presses **Buy the course · $29**. The app calls the `billing` function
   with `{ action: 'course_checkout' }`. It returns 409 if they already own it, and 503 while
   `CHECKOUT_ENABLED` is off.
2. The function opens a Stripe Checkout in `payment` mode for the price with lookup key
   `course_football_iq`, with `metadata: { product: 'football_iq', user_id }` on the session
   and the payment intent. Promotion codes are allowed.
3. Stripe sends the buyer back to `/learn?purchase=success`. The page polls
   `course_access()` every 2 seconds for 30 seconds and unlocks as soon as it turns true.
4. `checkout.session.completed` (or `checkout.session.async_payment_succeeded` for delayed
   payment methods) reaches `stripe-webhook`, which calls `public.course_apply_purchase`.
   Retried events are no-ops.
5. A full refund in Stripe sends `charge.refunded`; `public.course_apply_refund` sets
   `refunded_at` and the lessons lock again. Partial refunds keep access.

## Launch checklist

1. In Stripe (sandbox first, then live): create product **Football IQ course** with a one-time
   price of **$29.00 USD** and lookup key `course_football_iq`.
2. Add `checkout.session.completed`, `checkout.session.async_payment_succeeded` and
   `charge.refunded` to the webhook endpoint's events.
3. Deploy the `billing` and `stripe-webhook` functions.
4. The course uses the same switch as paid plans: `VITE_CHECKOUT_ENABLED=true` in Vercel and
   `CHECKOUT_ENABLED=true` as a function secret. Until then the button reads **Coming soon**.

## Scenarios

1. Signed out at `/learn`: the outline, Module 1 open, later lessons locked, **Sign in to buy**.
2. Signed in, no purchase, on any plan (Starter, Team, Program, no team): locked lessons and
   **Buy the course · $29**, which opens Stripe Checkout.
3. Pay with test card `4242 4242 4242 4242`: back on `/learn` the page says
   `Thanks for buying Football IQ. Unlocking your lessons…`, then
   `Football IQ is yours. Every lesson is unlocked.` If the webhook takes longer than 30
   seconds: `Your payment went through, and your lessons will unlock in a minute.`
4. Cancel on the Checkout page: `/learn?purchase=canceled` says
   `Checkout was canceled. You have not been charged.`
5. Pressing Buy again after buying returns `You already own the course`.
6. Fully refund the payment in Stripe: the lessons lock again on the next page load.
7. Opening a locked lesson by URL shows its summary and the Buy card, never its text.
