import { BRAND } from '../lib/brand'
import { DailyRead } from './DailyRead'

const startFree =
  'inline-flex items-center justify-center rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground hover:bg-primary/85 focus-visible:focus-ring'
const quiet =
  'inline-flex h-11 items-center justify-center rounded-lg border bg-card px-3 text-sm font-semibold hover:bg-accent focus-visible:focus-ring'

/**
 * The 3D version of the daily game. Hidden for now: no route serves it, and /daily runs
 * the 2D game in src/daily. Kept to build on.
 *
 * It was the public game at /daily: no sign-in, its own page so a shared link previews as the
 * game. It doubles as a way into the product: the header links to the landing page and
 * signup on every screen, and the score screen ends on a card that does the same with
 * the plans. `/` and `/#plans` show the landing page to visitors (see landing/gate.ts).
 */
export function DailyPage() {
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex items-center justify-between gap-3 border-b px-4 py-2">
        <a href="/daily" className="font-display text-lg font-bold">
          Daily Read
        </a>
        <nav className="flex items-center gap-3">
          <a href="/" className="text-sm text-muted-foreground hover:text-foreground">
            What is {BRAND.name}?
          </a>
          <a href="/signup" className={`${startFree} h-9`}>
            Start free
          </a>
        </nav>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto">
        <DailyRead
          footer={
            <section className="mt-2 w-full rounded-xl border bg-card p-4 text-left text-sm">
              <h2 className="font-semibold">Coach? Put your own plays in here.</h2>
              <p className="mt-1 text-muted-foreground">
                {BRAND.name} turns your playbook into 3D reps from each player&apos;s view. Your
                players read the coverage on your plays, graded by the reads you set.
              </p>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <a href="/" className={quiet}>
                  How it works
                </a>
                <a href="/#plans" className={quiet}>
                  Plans
                </a>
                <a href="/signup" className={`${startFree} h-11`}>
                  Start free
                </a>
              </div>
            </section>
          }
        />
      </main>
    </div>
  )
}
