# What we should charge

Recommended plans and prices for Scheme HQ, based on what the app costs to run (see [pricing.md](pricing.md)) and what coaches already pay for similar tools.

> **Status: recommendation, not live.** There is no billing in the app yet. Prices are in US dollars per year.

> `plans.png` predates #105 and still shows film storage and the film add-on. It is no longer linked here; regenerate it before using it anywhere.

---

## The plans

|                                         | **Starter**           | **Team**                        | **Program**                                                           |
| --------------------------------------- | --------------------- | ------------------------------- | --------------------------------------------------------------------- |
| **Price**                               | Free                  | **$499 / year**                 | **$899 / year**                                                       |
| **Who it's for**                        | A coach trying it out | One team (varsity, JV or youth) | A whole program: up to 4 teams (varsity, JV, freshman, middle school) |
| **Coaches**                             | 1                     | Unlimited                       | Unlimited                                                             |
| **Players**                             | Up to 25              | Unlimited                       | Unlimited                                                             |
| **Plays in the playbook**               | 15                    | Unlimited                       | Unlimited                                                             |
| **3D helmet-cam replay**                | ✓                     | ✓                               | ✓                                                                     |
| **Draw plays, playbook, play sheets**   | ✓                     | ✓                               | ✓                                                                     |
| **Homework and rep tracking**           | —                     | ✓                               | ✓                                                                     |
| **Scout packs (weekly opponent looks)** | —                     | ✓                               | ✓                                                                     |
| **Depth chart and activity**            | —                     | ✓                               | ✓                                                                     |
| **Chart plays from your Hudl film**     | —                     | ✓ (coming this season)          | ✓ every team (coming this season)                                     |
| **Support**                             | Email                 | Email                           | Email, setup call                                                     |

**Founding coach offer: 50% off for life for the first 10 teams** ($249 a year for Team, $449 for Program), in return for feedback and a quote we can use.

---

## Why these prices

### 1. Below what coaches already pay

| Tool                      | What it does                                                                       | Price                                    |
| ------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------- |
| FirstDown PlayBook        | Digital playbook, unlimited users                                                  | $750 / year per team                     |
| Hudl (high school)        | Film and analysis                                                                  | $900–3,300 / year per team               |
| Hudl Assist (high school) | Film breakdown done for you                                                        | $1,500–4,000 / year per program          |
| Football Play Card        | Play cards and playbook                                                            | $36–180 / year per coach, teams by quote |
| **Scheme HQ Team**        | **3D helmet-cam replay, playbook, homework, scout packs, charting from Hudl film** | **$499 / year**                          |

- Team at $499 is about a third less than FirstDown's $750, and it adds 3D replay and charting from Hudl film that FirstDown doesn't have.
- We are not trying to replace Hudl. Coaches keep Hudl for film; Scheme HQ turns that film into plays players learn in 3D. We don't store the video, so we don't compete on film storage.
- $499 is low enough that a head coach can often pay from a booster or team budget without a long approval.

### 2. Strong margin over our costs

|                                             | Team                    | Program  |
| ------------------------------------------- | ----------------------- | -------- |
| Price                                       | $499                    | $899     |
| Card processing (Stripe, 2.9% + $0.30)      | −$14.77                 | −$26.37  |
| Email and function calls                    | $0 (inside free limits) | $0       |
| **Kept per customer, before fixed hosting** | **$484**                | **$873** |

The fixed costs are about $560 a year: $540 for paid hosting (Supabase Pro + Vercel Pro) plus a domain.

- **2 Team customers** (or 1 Program) cover all fixed costs for the year.
- **10 Team customers:** about $4,840 kept, minus about $560 fixed, leaves **about $4,280 a year**.
- **25 Team customers:** about $12,100 kept, minus about $560 fixed, leaves **about $11,550 a year**. Hosting stays the same until well past this.

Stripe isn't connected yet. Its fee is the only cost that grows with every sale.

### 3. Built around how schools buy

- **Priced per year**, because school budgets and purchase orders are annual. Offer an invoice for schools that can't pay by card.
- **Program pricing** lets a head coach buy once for every level, the way Hudl sells.
- **Starter stays free and small** so a coach can try the 3D replay with a few plays before asking anyone for money. It costs us almost nothing: no film and a small database.

### 4. No film storage to pay for

- The coach drops a Hudl export into the browser and charts each play on their own computer. The video is never uploaded, so film costs us nothing per GB.
- We save only what the coach charts: the game and clip details, tracks and the drawn play. That is a few small database rows per play.
- So there is no film allowance and no film add-on to sell. Charting from Hudl film is a Team and Program feature (the `film` flag in `public.plans`).
- Film storage itself (the R2 bucket, the per-team quota and the 50 GB add-on) was removed from the app in #104.
- Charting from a Hudl export is not shipped yet (#98, #99). Until it is, the app and these pages call it "coming this season".

---

## What to decide before launch

- [ ] Final prices (this file is a starting point).
- [ ] Whether Starter's limits (1 coach, 25 players, 15 plays) need to be enforced in the app, or just stated.
- [ ] Connect payments: Stripe Checkout for card, plus invoices for schools.
- [ ] Move to the paid setup before the first paid team: Vercel Pro and Supabase Pro.
- [ ] Buy a domain and set up Resend email on it, so invites reach players.

---

## Sources

- [Hudl high school pricing](https://www.hudl.com/pricing/high-school)
- [Hudl Assist high school pricing](https://www.hudl.com/pricing/high-school/assist)
- [FirstDown PlayBook pricing](https://firstdown.playbooktech.com/coaches-community/consistent-transparent-playbook-pricing)
- [Football Play Card pricing](https://footballplaycard.com/pricing)
- [Stripe pricing](https://stripe.com/pricing)

Competitor prices were checked November 2026 and come from vendor pages and posts. Confirm them before quoting a competitor to a coach.

## Change log

| Date       | Change                                                                                                                           |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-04 | Dropped film storage and the film add-on; added charting from Hudl film to Team and Program (#105). Margins redone without film. |
| 2026-11-22 | Created with recommended Starter, Team and Program plans.                                                                        |
