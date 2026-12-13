import { Link } from 'react-router'
import { ChevronRight, GraduationCap } from 'lucide-react'
import { COURSES } from './catalog'

/** Player Home link to the courses. */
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
        <span className="block font-semibold">Courses</span>
        <span className="block text-sm text-muted-foreground">
          {COURSES.map((c) => c.title).join(' and ')}: learn the game and the technique, one short
          lesson at a time.
        </span>
      </span>
      <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
    </Link>
  )
}
