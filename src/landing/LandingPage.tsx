import { Check, Minus } from 'lucide-react'
import { useEffect } from 'react'
import { Wordmark } from '@/components/brand/Wordmark'
import { BRAND } from '@/lib/brand'
import { CHECKOUT_ENABLED } from '@/lib/checkout'

type Feature = { title: string; body: string; image: string; alt: string; phone?: boolean }

const FEATURES: readonly Feature[] = [
  {
    title: 'Every player sees it through their own facemask',
    body: 'POV replay runs each play in 3D from the helmet of the player who has to execute it. Flip to broadcast or top-down, slow it to quarter speed, and run it against this week’s defense.',
    image: '/landing/pov.webp',
    alt: 'A play replayed in 3D from inside a player’s helmet, linemen set in front of him',
  },
  {
    title: 'One playbook for the whole staff',
    body: 'Draw routes and blocks, file plays by playbook and opponent, and print play sheets. Coordinators own their side of the ball.',
    image: '/landing/coach-home.webp',
    alt: 'Coach Home with scout tasks and links to the playbook, team, roster and depth chart',
  },
  {
    title: 'Scout packs, split by room',
    body: 'Build the week’s opponent looks, hand each section to a position coach, and turn them into cards your scout team can run.',
    image: '/landing/scout-pack.webp',
    alt: 'A scout pack board for the week, with looks grouped by room',
  },
  {
    title: 'Homework that gets done',
    body: 'Assign a play against a look. Players rep it on their phone. You see who passed, who’s late and who hasn’t opened it.',
    image: '/landing/player-home.webp',
    alt: 'Player Home on a phone with homework due, overdue and passed',
    phone: true,
  },
]

/**
 * Charting from a Hudl export (#97) is not shipped yet. The Hudl section and plan rows marked
 * `soon` carry a "Coming this season" tag; drop it when the chart page goes live.
 */
const HUDL_STEPS: readonly { title: string; body: string }[] = [
  {
    title: 'Drop in your Hudl export',
    body: 'Download the game from Hudl as clips with the breakdown, then drag the zip or folder into your browser. No upload.',
  },
  {
    title: 'Chart each play beside its clip',
    body: 'The clip plays next to the editor while you draw the play, matched to its row in your breakdown.',
  },
  {
    title: 'Video stays on your laptop',
    body: `The film is read on your computer and never sent to ${BRAND.name}. Only the play you draw is saved, ready for your players in 3D.`,
  },
]

type PlanRow = string | { off: string } | { text: string; soon: true }

type Plan = {
  name: string
  price: string
  note: string
  rows: readonly PlanRow[]
  featured?: boolean
}

// From marketing/plans.md. Prices are US dollars per year.
const PLANS: readonly Plan[] = [
  {
    name: 'Starter',
    price: 'Free',
    note: 'Try it with a few plays',
    rows: [
      '1 coach, up to 25 players',
      '15 plays',
      'POV replay in 3D',
      'Draw plays, playbook, play sheets',
      { off: 'Homework and scout packs' },
      { off: 'Chart plays from your Hudl film' },
      { off: 'Courses included' },
    ],
  },
  {
    name: 'Team',
    price: '$499',
    note: 'One team: varsity, JV or youth',
    featured: true,
    rows: [
      'Unlimited coaches and players',
      'Unlimited plays',
      'Everything in Starter',
      'Homework and rep tracking',
      'Scout packs, depth chart, activity',
      'Both courses for your coaches',
      { text: 'Chart plays from your Hudl film', soon: true },
    ],
  },
  {
    name: 'Program',
    price: '$899',
    note: 'Up to 4 teams in one program',
    rows: [
      'Everything in Team, for 4 teams',
      'Both courses for every coach and player',
      { text: 'Chart from Hudl film for every team', soon: true },
      'Setup call with your staff',
    ],
  },
]

const FAQ: readonly { q: string; a: string }[] = [
  {
    q: 'How do players get in?',
    a: 'Only by invite from their coach. There is no public sign-up for players and no way to find a team from outside it.',
  },
  {
    q: 'What about player privacy?',
    a: 'A coach confirms that a parent, guardian or school has consented before inviting a player. Players see only their own team. No ads, and we never sell data.',
  },
  {
    q: 'Can my school pay by invoice?',
    a: 'Yes. Plans are priced per year to fit school budgets, and we can invoice against a purchase order.',
  },
  {
    q: 'Does it replace our film service?',
    a: `No. Keep Hudl. ${BRAND.name} turns its film into plays your players learn in 3D. Charting straight from a Hudl export is coming this season, and the video never leaves your computer.`,
  },
]

/** Solid ring for keyboard focus; the global default is too faint on the navy background. */
const soonTag =
  'inline-flex shrink-0 items-center rounded-full border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground'

const focusRing = 'rounded-sm focus-visible:focus-ring'
const primary =
  'inline-flex h-11 items-center justify-center rounded-lg bg-primary px-5 font-medium text-primary-foreground hover:bg-primary/90 focus-visible:focus-ring'
const secondary =
  'inline-flex h-11 items-center justify-center rounded-lg border border-border bg-secondary px-5 font-medium text-secondary-foreground hover:bg-accent focus-visible:focus-ring'

export function LandingPage() {
  // The page renders after the browser's own jump to a #section, so make that jump here.
  useEffect(() => {
    const id = window.location.hash.slice(1)
    if (id !== '') document.getElementById(id)?.scrollIntoView()
  }, [])

  return (
    <div className="min-h-dvh overflow-x-clip bg-background text-foreground">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
        <a href="/" aria-label={`${BRAND.name} home`} className={focusRing}>
          <Wordmark />
        </a>
        <a
          href="/login"
          className={`text-sm font-medium text-muted-foreground hover:text-foreground ${focusRing}`}
        >
          Log in
        </a>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 pt-8 pb-16 sm:px-6 lg:grid-cols-[5fr_7fr] lg:pt-16">
          <div>
            <p className="text-sm font-medium tracking-wide text-primary uppercase">
              For high school football staffs and their players
            </p>
            <h1 className="mt-3 font-display text-5xl leading-[0.95] font-extrabold tracking-tight text-balance uppercase sm:text-7xl">
              {BRAND.tagline}
            </h1>
            <p className="mt-5 max-w-prose text-lg text-pretty text-muted-foreground">
              Draw a play once. Every player learns it in 3D from their own position, reps it as
              homework, and shows up Friday knowing the assignment.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href="/signup" className={primary}>
                Start free
              </a>
              <a href="/login" className={secondary}>
                Log in
              </a>
            </div>
            <p className="mt-4 text-sm text-muted-foreground">
              Free for one coach and 15 plays. No card needed.
            </p>
          </div>
          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-2xl shadow-black/40">
            <video
              className="block aspect-video w-full"
              src="/landing/draw-a-play.mp4"
              poster="/landing/draw-a-play-poster.webp"
              width={1280}
              height={720}
              controls
              muted
              playsInline
              preload="none"
              aria-label="Demo: setting a base alignment, drawing a play, checking it in 3D and saving it to the playbook"
            />
          </div>
        </section>

        <section className="border-t border-border bg-card/40" aria-labelledby="features">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
            <h2
              id="features"
              className="font-display text-4xl font-extrabold tracking-tight uppercase"
            >
              What it does
            </h2>
            <div className="mt-10 grid gap-12">
              {FEATURES.map((f, i) => (
                <article key={f.title} className="grid items-center gap-6 md:grid-cols-2 md:gap-10">
                  <div className={i % 2 === 1 ? 'md:order-2' : undefined}>
                    <h3 className="text-xl font-semibold">{f.title}</h3>
                    <p className="mt-3 text-pretty text-muted-foreground">{f.body}</p>
                  </div>
                  <img
                    src={f.image}
                    alt={f.alt}
                    loading="lazy"
                    className={
                      f.phone
                        ? 'mx-auto w-full max-w-[260px] rounded-2xl border border-border'
                        : 'w-full rounded-xl border border-border'
                    }
                  />
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6" aria-labelledby="hudl">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 id="hudl" className="font-display text-4xl font-extrabold tracking-tight uppercase">
              Chart from your Hudl film
            </h2>
            <span className={soonTag}>Coming this season</span>
          </div>
          <p className="mt-2 max-w-prose text-pretty text-muted-foreground">
            Keep Hudl for film. Turn the plays on it into plays your players learn in 3D, without
            sending the video anywhere.
          </p>
          <ol className="mt-8 grid gap-4 md:grid-cols-3">
            {HUDL_STEPS.map((step, i) => (
              <li key={step.title} className="rounded-xl border border-border bg-card p-6">
                <p className="font-display text-3xl font-extrabold text-primary">{i + 1}</p>
                <h3 className="mt-2 text-lg font-semibold">{step.title}</h3>
                <p className="mt-2 text-pretty text-muted-foreground">{step.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="border-t border-border bg-card/40" aria-labelledby="who">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
            <h2 id="who" className="font-display text-4xl font-extrabold tracking-tight uppercase">
              Who it’s for
            </h2>
            <div className="mt-8 grid gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-border bg-card p-6">
                <h3 className="text-lg font-semibold">Coaches</h3>
                <p className="mt-2 text-muted-foreground">
                  Install plays faster, run scout weeks without the whiteboard, and know before
                  practice which players have learned the game plan.
                </p>
              </div>
              <div className="rounded-xl border border-border bg-card p-6">
                <h3 className="text-lg font-semibold">Players</h3>
                <p className="mt-2 text-muted-foreground">
                  Open a play on your phone, watch it from your spot on the field, and rep it until
                  it sticks. Your coach sends the invite; there is nothing to buy.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="border-t border-border" aria-labelledby="plans">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
            <h2
              id="plans"
              className="font-display text-4xl font-extrabold tracking-tight uppercase"
            >
              Plans
            </h2>
            <p className="mt-2 text-muted-foreground">Priced per year, the way schools budget.</p>
            <div className="mt-8 grid gap-4 lg:grid-cols-3">
              {PLANS.map((p) => (
                <div
                  key={p.name}
                  className={`flex flex-col rounded-xl border bg-card p-6 ${
                    p.featured ? 'border-primary' : 'border-border'
                  }`}
                >
                  <h3 className="text-lg font-semibold">{p.name}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{p.note}</p>
                  <p className="mt-4 text-3xl font-semibold">
                    {p.price}
                    {p.price !== 'Free' ? (
                      <span className="text-base font-normal text-muted-foreground"> / year</span>
                    ) : null}
                  </p>
                  <ul className="mt-5 grid flex-1 content-start gap-2.5 text-sm">
                    {p.rows.map((row) =>
                      typeof row === 'string' ? (
                        <li key={row} className="flex gap-2">
                          <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                          {row}
                        </li>
                      ) : 'text' in row ? (
                        <li key={row.text} className="flex gap-2">
                          <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                          <span>
                            {row.text} <span className={soonTag}>Coming this season</span>
                          </span>
                        </li>
                      ) : (
                        <li key={row.off} className="flex gap-2 text-muted-foreground">
                          <Minus className="mt-0.5 size-4 shrink-0" aria-hidden />
                          <span>
                            <span className="sr-only">Not included: </span>
                            {row.off}
                          </span>
                        </li>
                      ),
                    )}
                  </ul>
                  {p.price === 'Free' || CHECKOUT_ENABLED ? (
                    <a href="/signup" className={`mt-6 ${p.featured ? primary : secondary}`}>
                      {p.price === 'Free' ? 'Start free' : `Start with ${p.name}`}
                    </a>
                  ) : (
                    <p className="mt-6 inline-flex h-11 items-center justify-center rounded-lg border border-dashed border-border px-5 font-medium text-muted-foreground">
                      Coming soon
                    </p>
                  )}
                </div>
              ))}
            </div>
            <p className="mt-4 text-sm text-muted-foreground">
              {CHECKOUT_ENABLED
                ? 'Plans renew yearly. Schools can pay by invoice against a purchase order.'
                : 'Paid plans open soon. Start free today; everything you build carries over when you upgrade.'}
            </p>
          </div>
        </section>

        <section className="mx-auto max-w-3xl px-4 py-16 sm:px-6" aria-labelledby="faq">
          <h2 id="faq" className="font-display text-4xl font-extrabold tracking-tight uppercase">
            Questions
          </h2>
          <div className="mt-6 divide-y divide-border border-y border-border">
            {FAQ.map((item) => (
              <details key={item.q} className="group py-4">
                <summary
                  className={`cursor-pointer list-none font-medium marker:hidden ${focusRing}`}
                >
                  <span className="flex items-center justify-between gap-4">
                    {item.q}
                    <span
                      className="text-muted-foreground transition-transform group-open:rotate-45"
                      aria-hidden
                    >
                      +
                    </span>
                  </span>
                </summary>
                <p className="mt-3 text-pretty text-muted-foreground">{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 pb-20 text-center sm:px-6">
          <h2 className="font-display text-3xl font-extrabold tracking-tight text-balance uppercase">
            Put your next install in their helmets.
          </h2>
          <div className="mt-6 flex justify-center gap-3">
            <a href="/signup" className={primary}>
              Start free
            </a>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-muted-foreground sm:px-6">
          <span>
            © {new Date().getFullYear()} {BRAND.name}
          </span>
          <nav aria-label="Legal and account" className="flex flex-wrap items-center gap-4">
            <a href="/terms" className={`hover:text-foreground ${focusRing}`}>
              Terms
            </a>
            <a href="/privacy" className={`hover:text-foreground ${focusRing}`}>
              Privacy
            </a>
            <a href="/login" className={`hover:text-foreground ${focusRing}`}>
              Log in
            </a>
          </nav>
        </div>
      </footer>
    </div>
  )
}
