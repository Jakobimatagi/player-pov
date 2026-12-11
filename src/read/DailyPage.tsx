import { BRAND } from '../lib/brand'
import { DailyRead } from './DailyRead'

/**
 * The public game at /daily: no sign-in, its own page so a shared link previews as the
 * game. The footer points back to the product.
 */
export function DailyPage() {
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex items-center justify-between border-b px-4 py-2">
        <a href="/daily" className="font-display text-lg font-bold">
          Daily Read
        </a>
        <a href="/" className="text-sm text-muted-foreground hover:text-foreground">
          by {BRAND.name}
        </a>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto">
        <DailyRead
          footer={
            <a
              href="/"
              className="mt-2 block w-full rounded-xl border bg-card p-4 text-left text-sm hover:bg-accent"
            >
              <span className="block font-semibold">Coach? Put your own plays in here.</span>
              <span className="block text-muted-foreground">
                {BRAND.name} turns your playbook into 3D reps from each player&apos;s view, with the
                reads you set.
              </span>
            </a>
          }
        />
      </main>
    </div>
  )
}
