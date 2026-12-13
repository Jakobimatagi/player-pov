# Courses

Two original courses at `/learn`, written for high school players and coaches:

- **Football IQ** (`/learn/football-iq`): the language and ideas of the game.
- **Football Fundamentals** (`/learn/football-fundamentals`): stance, footwork, hands,
  tackling and the technique of every position, plus special teams and how to coach it.

In each course Module 1 is free. The rest is sold separately from team subscriptions:

| What                       | Price    | Who                                                 |
| -------------------------- | -------- | --------------------------------------------------- |
| One course                 | $29 once | anyone, for their own account                       |
| Both courses (bundle)      | $45 once | anyone with no course yet                           |
| Team plan ($499 a year)    | included | the team's head coach and coaches                   |
| Program plan ($899 a year) | included | every coach and every player on the program's teams |

Players and parents outside a Program plan buy for themselves. A plan's courses last while
the plan is active (the same rule as `app.plan_of`); a purchase lasts for good.

## Where the content lives

- `course/courses.json`: the course folders in catalog order. The folder name is the
  course id.
- `course/<id>/outline.json`: title, tagline, then modules and lessons in order (slug, title,
  summary, minutes, `free`). A lesson listed here without a `<slug>.md` shows as "Coming
  soon". Slugs are unique across every course.
- `course/<id>/<slug>.md`: one lesson, in the Markdown subset described in
  `src/learn/markdown.ts`. Every lesson ends with `## Check yourself` and `Q:` / `A:` pairs.
- `node scripts/build-course.mjs` writes a new `supabase/migrations/<ts>_course_content.sql`
  holding every course. `npm test` fails while that migration is stale.
- `src/learn/catalog.ts` imports the same outlines for titles and taglines, and
  `src/learn/demoCourse.ts` bundles the free lessons only, for the demo with no backend.

## Who can read what

The paywall is in the database (`supabase/migrations/20261219000000_courses.sql`, checked by
`supabase/tests/course.test.sql`):

- Anyone, signed in or not, reads `courses`, the outlines (`course_lessons`) and free lesson
  text.
- Locked lesson text (`course_lesson_bodies`) is readable when `app.has_course(course)` is
  true: the user bought that course or the bundle (`course_purchases`, not refunded), or a
  plan includes the courses for them.
- `public.course_access()` returns the ids of the courses the caller can read in full.
- `course_purchases` (one row per user and product) is written only by the `stripe-webhook`
  function (service role).
- `course_progress` holds finished lessons, one row per user and lesson.

## How a purchase works

1. A signed-in reader on a course page presses **Buy Football IQ · $29** (or the other
   course), or **Both courses · $45**. The bundle button shows only to a reader with no
   course yet. The app calls the `billing` function with
   `{ action: 'course_checkout', product, course }`, where `product` is `football_iq`,
   `football_fundamentals` or `courses_bundle` and `course` is the page to come back to. It
   returns 409 if the reader can already read what they are buying (or asks for the bundle
   with a course already), and 503 while `CHECKOUT_ENABLED` is off.
2. The function opens a Stripe Checkout in `payment` mode for the price with lookup key
   `course_football_iq`, `course_football_fundamentals` or `course_bundle`, with
   `metadata: { product, user_id }` on the session and the payment intent. Promotion codes
   are allowed.
3. Stripe sends the buyer back to `/learn/<course>?purchase=success`. The page polls
   `course_access()` every 2 seconds for 30 seconds and unlocks as soon as it lists the
   course. Old `/learn?purchase=...` returns go on to `/learn/football-iq`.
4. `checkout.session.completed` (or `checkout.session.async_payment_succeeded` for delayed
   payment methods) reaches `stripe-webhook`, which calls `public.course_apply_purchase`
   with the product. Retried events are no-ops.
5. A full refund in Stripe sends `charge.refunded`; `public.course_apply_refund` sets
   `refunded_at` and the lessons lock again. Partial refunds keep access.

## Launch checklist

1. In Stripe (sandbox first, then live), one-time USD prices:
   - **Football IQ course**, $29.00, lookup key `course_football_iq`.
   - **Football Fundamentals course**, $29.00, lookup key `course_football_fundamentals`.
   - **Both courses**, $45.00, lookup key `course_bundle`.
2. Add `checkout.session.completed`, `checkout.session.async_payment_succeeded` and
   `charge.refunded` to the webhook endpoint's events.
3. Deploy the `billing` and `stripe-webhook` functions.
4. Courses use the same switch as paid plans: `VITE_CHECKOUT_ENABLED=true` in Vercel and
   `CHECKOUT_ENABLED=true` as a function secret. Until then the buttons read **Coming soon**.

## Scenarios

1. Signed out at `/learn`: both courses, each marked **Module 1 free · $29**. A course page
   shows Module 1 open, later lessons locked, and **Sign in to buy**.
2. Signed in with no course and no plan: locked lessons, **Buy Football IQ · $29** and
   **Both courses · $45**, each opening Stripe Checkout.
3. Pay with test card `4242 4242 4242 4242`: back on the course page it says
   `Thanks for your purchase. Unlocking your lessons…`, then
   `Football IQ is yours. Every lesson is unlocked.` If the webhook takes longer than 30
   seconds: `Your payment went through, and your lessons will unlock in a minute.`
4. With Football IQ bought, Football Fundamentals shows only **Buy Football Fundamentals ·
   $29**, no bundle. `/learn` marks Football IQ **Yours**.
5. Buy the bundle: both courses unlock.
6. Cancel on the Checkout page: `?purchase=canceled` says
   `Checkout was canceled. You have not been charged.`
7. Pressing Buy again for a course you have returns `You already have this course`.
8. A coach on a Team plan, or a coach or player on a Program plan: every lesson is open, with
   no Buy card. A player on a Team plan sees the Buy card.
9. Fully refund a payment in Stripe: that purchase's lessons lock again on the next page load.
10. Opening a locked lesson by URL shows its summary and the Buy card, never its text.
11. An old link `/learn/<lesson>` goes to `/learn/football-iq/<lesson>`.
