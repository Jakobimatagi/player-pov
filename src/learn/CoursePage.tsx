import { useEffect, useSyncExternalStore } from 'react'
import { Link } from 'react-router'
import { ArrowRight, CheckCircle2, ChevronRight, Circle, Clock, Lock } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { getAuthSnap, startAuth, subscribeAuth } from '../auth/session'
import type { TeamRole } from '../data/database.types'
import { CourseFrame, UnlockCard } from './CourseFrame'
import {
  COURSE_TAGLINE,
  COURSE_TITLE,
  groupModules,
  lessonState,
  nextLesson,
  progress,
  type LessonState,
} from './courseView'
import { useCourse, type CourseData } from './useCourse'

const STATE_ICON: Record<LessonState, typeof Circle> = {
  done: CheckCircle2,
  open: Circle,
  locked: Lock,
  soon: Clock,
}

/**
 * /learn: the Football IQ course. Module 1 is free to everyone; the rest needs a team on
 * the Team or Program plan. Locked lessons stay in the list so readers see what they get.
 */
export function CoursePage({
  initial,
  role: roleProp,
  signedIn: signedInProp,
}: {
  /** Renders without fetching (tests). */
  initial?: CourseData
  role?: TeamRole | null
  signedIn?: boolean
}) {
  const snap = useSyncExternalStore(subscribeAuth, getAuthSnap, getAuthSnap)
  useEffect(() => {
    startAuth()
  }, [])
  const role = roleProp !== undefined ? roleProp : snap.role
  const signedIn = signedInProp ?? snap.session != null
  const account = snap.session?.user.email ?? 'Account'
  const { load } = useCourse(snap.session?.user.id ?? null, initial)

  return (
    <CourseFrame role={role} account={account} title={COURSE_TITLE} eyebrow="Course">
      {load.status === 'loading' && <p className="text-sm text-muted-foreground">Loading…</p>}
      {load.status === 'error' && <p>Couldn&apos;t load the course. {load.text}</p>}
      {load.status === 'ready' && (
        <CourseOutline data={load.data} role={role} signedIn={signedIn} />
      )}
    </CourseFrame>
  )
}

function CourseOutline({
  data,
  role,
  signedIn,
}: {
  data: CourseData
  role: TeamRole | null
  signedIn: boolean
}) {
  const finished = new Set(data.finished)
  const modules = groupModules(data.lessons)
  const next = nextLesson(data.lessons, data.access, finished)
  const stats = progress(data.lessons, data.access, finished)
  const totalMinutes = data.lessons.reduce((sum, l) => sum + l.minutes, 0)

  return (
    <div className="space-y-6">
      <section className="rounded-xl border bg-card p-5">
        <p className="text-lg leading-7">{COURSE_TAGLINE}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          {modules.length} modules · {data.lessons.length} lessons · about{' '}
          {totalMinutes < 90 ? `${totalMinutes} minutes` : `${Math.round(totalMinutes / 60)} hours`}
        </p>
        {stats.total > 0 && (
          <div className="mt-4">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">
                {stats.done} of {stats.total} lessons finished
              </span>
              <span className="text-muted-foreground">{stats.percent}%</span>
            </div>
            <div
              className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-valuenow={stats.percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Course progress"
            >
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${stats.percent}%` }}
              />
            </div>
          </div>
        )}
        {next != null && (
          <Button asChild size="lg" className="mt-4 px-4">
            <Link to={`/learn/${next.slug}`}>
              {stats.done === 0 ? 'Start' : 'Continue'}: {next.title}
              <ArrowRight data-icon="inline-end" />
            </Link>
          </Button>
        )}
      </section>

      {!data.access && <UnlockCard role={role} signedIn={signedIn} />}

      {modules.map((mod) => {
        const allFree = mod.lessons.every((l) => l.free)
        return (
          <section key={mod.position} aria-labelledby={`module-${mod.position}`}>
            <div className="mb-2 flex items-center gap-2">
              <h2
                id={`module-${mod.position}`}
                className="font-display text-xl font-extrabold tracking-wide uppercase"
              >
                <span className="text-muted-foreground">{mod.position}.</span> {mod.title}
              </h2>
              {allFree && !data.access && <Badge variant="secondary">Free</Badge>}
            </div>
            <ul className="divide-y overflow-hidden rounded-xl border bg-card">
              {mod.lessons.map((lesson) => {
                const state = lessonState(lesson, data.access, finished)
                const Icon = STATE_ICON[state]
                const inner = (
                  <>
                    <Icon
                      className={cn(
                        'size-5 shrink-0',
                        state === 'done' ? 'text-success' : 'text-muted-foreground',
                      )}
                      aria-label={
                        state === 'done' ? 'Finished' : state === 'locked' ? 'Locked' : undefined
                      }
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{lesson.title}</span>
                      <span className="block text-sm text-muted-foreground">{lesson.summary}</span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {state === 'soon' ? 'Coming soon' : `${lesson.minutes} min`}
                    </span>
                  </>
                )
                return (
                  <li key={lesson.slug} data-state={state}>
                    {state === 'soon' ? (
                      <div className="flex items-center gap-3 p-4 opacity-60">{inner}</div>
                    ) : (
                      <Link
                        to={`/learn/${lesson.slug}`}
                        className="group flex items-center gap-3 p-4 transition-colors outline-none hover:bg-accent/60 focus-visible:focus-ring"
                      >
                        {inner}
                        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                      </Link>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
