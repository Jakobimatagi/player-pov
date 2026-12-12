import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link, useLocation } from 'react-router'
import { ArrowRight, CheckCircle2, ChevronRight, Circle, Clock, Lock } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { getAuthSnap, startAuth, subscribeAuth } from '../auth/session'
import { getCourseAccess } from '../data/course'
import type { TeamRole } from '../data/database.types'
import { supabase } from '../data/supabase'
import { CourseFrame, UnlockCard } from './CourseFrame'
import {
  COURSE_TAGLINE,
  COURSE_TITLE,
  groupModules,
  lessonState,
  nextLesson,
  progress,
  purchaseReturn,
  roleLoading,
  type LessonState,
} from './courseView'
import { useCourse, type CourseData } from './useCourse'
import { accountLabel } from '@/lib/account'

const STATE_ICON: Record<LessonState, typeof Circle> = {
  done: CheckCircle2,
  open: Circle,
  locked: Lock,
  soon: Clock,
}

/** After Stripe Checkout: wait for the webhook to record the purchase, then say so. */
type Arrival = 'none' | 'waiting' | 'arrived' | 'slow' | 'canceled'
const POLL_MS = 2000
const POLL_TRIES = 15

/**
 * /learn: the Football IQ course. Module 1 is free to everyone; the rest is a one-time
 * purchase per person. Locked lessons stay in the list so readers see what they get.
 */
export function CoursePage({
  initial,
  role: roleProp,
  signedIn: signedInProp,
  checkoutEnabled,
}: {
  /** Renders without fetching (tests). */
  initial?: CourseData
  role?: TeamRole | null
  signedIn?: boolean
  checkoutEnabled?: boolean
}) {
  const { search } = useLocation()
  const snap = useSyncExternalStore(subscribeAuth, getAuthSnap, getAuthSnap)
  useEffect(() => {
    startAuth()
  }, [])
  // undefined until the role is known, so the first paint doesn't use the wrong shell.
  const role = roleProp !== undefined ? roleProp : roleLoading(snap) ? undefined : snap.role
  const signedIn = signedInProp ?? snap.session != null
  const account = accountLabel(snap.session?.user.email, supabase == null ? 'Account' : null)
  const { load, reload } = useCourse(snap.session?.user.id ?? null, initial)
  const [arrival, setArrival] = useState<Arrival>(() => {
    const back = purchaseReturn(search)
    return back === 'success' ? 'waiting' : back === 'canceled' ? 'canceled' : 'none'
  })

  // The webhook usually lands within a few seconds of Stripe sending the buyer back.
  useEffect(() => {
    if (arrival !== 'waiting' || supabase == null) return
    let tries = 0
    let live = true
    let timer = 0
    const tick = () => {
      tries++
      void getCourseAccess()
        .catch(() => false)
        .then((access) => {
          if (!live) return
          if (access) {
            setArrival('arrived')
            reload()
          } else if (tries >= POLL_TRIES) setArrival('slow')
          else timer = window.setTimeout(tick, POLL_MS)
        })
    }
    timer = window.setTimeout(tick, 0)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [arrival, reload])

  return (
    <CourseFrame role={role} account={account} title={COURSE_TITLE} eyebrow="Course">
      {arrival !== 'none' && <ArrivalNote arrival={arrival} />}
      {load.status === 'loading' && <p className="text-sm text-muted-foreground">Loading…</p>}
      {load.status === 'error' && <p>Couldn&apos;t load the course. {load.text}</p>}
      {load.status === 'ready' && (
        <CourseOutline data={load.data} signedIn={signedIn} checkoutEnabled={checkoutEnabled} />
      )}
    </CourseFrame>
  )
}

const ARRIVAL_TEXT: Record<Exclude<Arrival, 'none'>, string> = {
  waiting: 'Thanks for buying Football IQ. Unlocking your lessons…',
  arrived: 'Football IQ is yours. Every lesson is unlocked.',
  slow: 'Your payment went through, and your lessons will unlock in a minute. Refresh the page if they are still locked.',
  canceled: 'Checkout was canceled. You have not been charged.',
}

function ArrivalNote({ arrival }: { arrival: Exclude<Arrival, 'none'> }) {
  return (
    <p
      role="status"
      className={cn(
        'mb-5 rounded-xl border p-4 text-sm',
        arrival === 'arrived' ? 'border-success/40 bg-success/10' : 'bg-card',
      )}
    >
      {ARRIVAL_TEXT[arrival]}
    </p>
  )
}

function CourseOutline({
  data,
  signedIn,
  checkoutEnabled,
}: {
  data: CourseData
  signedIn: boolean
  checkoutEnabled?: boolean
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

      {!data.access && <UnlockCard signedIn={signedIn} checkoutEnabled={checkoutEnabled} />}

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
