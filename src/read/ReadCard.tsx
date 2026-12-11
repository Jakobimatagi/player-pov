import { Link } from 'react-router'
import { ChevronRight, Crosshair } from 'lucide-react'

/** Home link to the read game. */
export function ReadCard() {
  return (
    <Link
      to="/read"
      className="group mb-5 flex items-center gap-4 rounded-xl border bg-card p-4 transition-colors outline-none hover:border-foreground/20 hover:bg-accent/60 focus-visible:focus-ring"
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
        <Crosshair className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">QB reads</span>
        <span className="block text-sm text-muted-foreground">
          Read the coverage and make the throw: the Daily Read and your team&apos;s plays.
        </span>
      </span>
      <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
    </Link>
  )
}
