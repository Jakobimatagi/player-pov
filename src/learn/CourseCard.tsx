import { Link } from 'react-router'
import { ChevronRight, GraduationCap } from 'lucide-react'
import { COURSE_TAGLINE, COURSE_TITLE } from './courseView'

/** Player Home link to the course. */
export function CourseCard() {
  return (
    <Link
      to="/learn"
      className="group mb-5 flex items-center gap-4 rounded-xl border bg-card p-4 transition-colors outline-none hover:border-foreground/20 hover:bg-accent/60 focus-visible:focus-ring"
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
        <GraduationCap className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{COURSE_TITLE} course</span>
        <span className="block text-sm text-muted-foreground">{COURSE_TAGLINE}</span>
      </span>
      <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
    </Link>
  )
}
