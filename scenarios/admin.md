# Owner admin page (/admin)

One page for the owner: money from Stripe, growth from the database, and a link to Vercel Web Analytics for traffic. Everyone else, signed in or not, sees "Page not found" (or the login page when signed out).

## Who gets in

- `app.admins` lists the accounts that may open `/admin`. No client role can read or write it. `public.is_admin()` tells the page whether to show the dashboard.
- `public.admin_overview()` (counts and sums only, no names or emails) and the `admin-stats` Edge Function both check `app.admins` again on the server, so hiding the page in the browser is not what protects the data.
- No account id or email is in the repo. Add the owner once, in the Supabase SQL editor, after the migration has run:

  ```sql
  insert into app.admins (user_id) select id from auth.users where email = '<owner email>';
  ```

  Remove someone with `delete from app.admins where user_id = '<id>';`. Never add a test account.

## Where each number comes from

| Section | Source                                                                                                                                                       |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Money   | `admin-stats` reads Stripe with `STRIPE_SECRET_KEY`: paid charges and refunds over the last 12 months, running subscriptions (yearly value) and the balance. |
| Courses | `course_purchases`, written by the Stripe webhook.                                                                                                           |
| Growth  | `admin_overview()`: accounts, teams, coaches, players and plays, per week for 12 weeks, and every team's plan as `app.plan_of` sees it.                      |
| Traffic | Vercel Web Analytics (`/_vercel/insights/script.js` in `index.html` and `daily/index.html`, no cookies). The page links to the Vercel dashboard for it.      |

The Stripe key never reaches the browser. `admin-stats` only reads; it creates, changes and refunds nothing.

## Setup

1. Merge: `deploy.yml` pushes `20261220000000_admin.sql`.
2. Deploy the function (it uses the `STRIPE_SECRET_KEY` and `APP_URL` secrets billing already has):

   ```bash
   supabase functions deploy admin-stats --project-ref bfaopibbbldsxvjprfdx
   ```

3. Add the owner to `app.admins` (above).
4. Vercel dashboard → **scheme-hq** → **Analytics** → **Enable**. The script returns 404 until this is on, and nothing is counted. It is free on Hobby within Vercel's monthly event allowance.

## Scenario 1 — Only the owner sees the numbers

**Preconditions:** Signed in on https://www.schemehq.app as a coach who is not in `app.admins`.

**Steps:**

1. Open `/admin`.

**Expected:**

- "Page not found".
- Calling `admin-stats` with that coach's token answers 403 "Admins only", and Stripe is not called.

## Scenario 2 — The owner sees money, growth and traffic

**Preconditions:** Signed in as the owner, who is in `app.admins`.

**Steps:**

1. Open `/admin`.

**Expected:**

- **Money:** last 30 days and last 12 months after refunds, yearly plan revenue, refunds, plans in Stripe, course sales and the Stripe balance.
- **Growth:** accounts, teams, coaches and players, plays, and bars for the last 12 weeks.
- **Traffic:** an **Open Vercel Analytics** button.

## Scenario 3 — Signed out

**Steps:**

1. Sign out and open `/admin`.

**Expected:**

- The login page, and `/admin` again after signing in.
