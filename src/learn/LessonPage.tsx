import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link, useParams } from 'react-router'
import { ArrowLeft, ArrowRight, Check, CheckCircle2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getAuthSnap, startAuth, subscribeAuth } from '../auth/session'
import { getLessonBody } from '../data/course'
import type { TeamRole } from '../data/database.types'
import { supabase } from '../data/supabase'
import { coursePath, findCourse, lessonPath } from './catalog'
import { CourseFrame, UnlockCard } from './CourseFrame'
import { DEMO_BODIES } from './demoCourse'
import { lessonState, neighbours, roleLoading } from './courseView'
import { LessonBody } from './LessonBody'
import { useCourse, type CourseData } from './useCourse'
import { accountLabel } from '@/lib/account'

type Body = { status: 'loading' } | { status: 'error' } | { status: 'ready'; text: string | null }

/** /learn/:course/:slug: one lesson, a Finished button, and the lessons either side. */
export function LessonPage({
  initial,
  initialBody,
  course: courseProp,
  slug: slugProp,
  role: roleProp,
  signedIn: signedInProp,
  checkoutEnabled,
}: {
  /** Renders without fetching (tests). */
  initial?: CourseData
  initialBody?: string | null
  course?: string
  slug?: string
  role?: TeamRole | null
  signedIn?: boolean
  checkoutEnabled?: boolean
}) {
  const params = useParams()
  const slug = slugProp ?? params.slug ?? ''
  const courseId = courseProp ?? params.course ?? ''
  const course = findCourse(courseId)
  const snap = useSyncExternalStore(subscribeAuth, getAuthSnap, getAuthSnap)
  useEffect(() => {
    startAuth()
  }, [])
  // undefined until the role is known, so the first paint doesn't use the wrong shell.
  const role = roleProp !== undefined ? roleProp : roleLoading(snap) ? undefined : snap.role
  const signedIn = signedInProp ?? snap.session != null
  const account = accountLabel(snap.session?.user.email, supabase == null ? 'Account' : null)
  const userId = snap.session?.user.id ?? null
  const { load, toggleFinished } = useCourse(courseId, userId, initial)

  const [fetched, setFetched] = useState<{ key: string; body: Body } | null>(null)
  const bodyKey = `${slug}:${userId ?? ''}`
  useEffect(() => {
    if (initialBody !== undefined || supabase == null) return
    let live = true
    getLessonBody(slug).then(
      (text) => live && setFetched({ key: bodyKey, body: { status: 'ready', text } }),
      () => live && setFetched({ key: bodyKey, body: { status: 'error' } }),
    )
    return () => {
      live = false
    }
  }, [slug, bodyKey, initialBody])
  const body: Body =
    initialBody !== undefined
      ? { status: 'ready', text: initialBody }
      : supabase == null
        ? { status: 'ready', text: DEMO_BODIES[slug] ?? null }
        : fetched?.key === bodyKey
          ? fetched.body
          : { status: 'loading' }

  const [saveError, setSaveError] = useState<string | null>(null)
  useEffect(() => {
    window.scrollTo?.(0, 0)
  }, [slug])

  const lesson = load.status === 'ready' ? load.data.lessons.find((l) => l.slug === slug) : null
  const back =
    course != null
      ? { to: coursePath(course.id), label: course.title }
      : { to: '/learn', label: 'Courses' }

  if (course != null && load.status !== 'ready') {
    return (
      <CourseFrame role={role} account={account} title="Lesson" back={back}>
        <p className="text-sm text-muted-foreground">
          {load.status === 'error' ? "Couldn't load the course." : 'Loading…'}
        </p>
      </CourseFrame>
    )
  }
  if (course == null || lesson == null) {
    return (
      <CourseFrame role={role} account={account} title="Lesson not found" back={back}>
        <p>
          That lesson isn&apos;t in the course.{' '}
          <Link to={back.to} className="text-primary underline-offset-4 hover:underline">
            See all lessons
          </Link>
        </p>
      </CourseFrame>
    )
  }

  if (load.status !== 'ready') return null
  const finished = new Set(load.data.finished)
  const offerBundle = (load.data.owned ?? []).length === 0
  const state = lessonState(lesson, load.data.access, finished)
  const { prev, next } = neighbours(load.data.lessons, slug)
  const done = state === 'done'

  const toggle = () => {
    setSaveError(null)
    toggleFinished(slug, !done).catch((err: unknown) =>
      setSaveError(err instanceof Error ? err.message : 'Could not save'),
    )
  }

  return (
    <CourseFrame role={role} account={account} title={lesson.title} back={back}>
      <p className="text-sm text-muted-foreground">
        Module {lesson.modulePosition}: {lesson.moduleTitle} · {lesson.minutes} min read
      </p>

      {state === 'soon' && (
        <p className="mt-6 rounded-xl border border-dashed p-6 text-muted-foreground">
          This lesson is coming soon.
        </p>
      )}
      {state === 'locked' && (
        <div className="mt-6 space-y-4">
          <p className="text-lg leading-7">{lesson.summary}</p>
          <UnlockCard
            course={course}
            signedIn={signedIn}
            offerBundle={offerBundle}
            checkoutEnabled={checkoutEnabled}
            title="This lesson is part of the full course"
          />
        </div>
      )}
      {(state === 'open' || state === 'done') && (
        <>
          {body.status === 'loading' && (
            <p className="mt-6 text-sm text-muted-foreground">Loading…</p>
          )}
          {body.status === 'error' && <p className="mt-6">Couldn&apos;t load this lesson.</p>}
          {body.status === 'ready' && body.text == null && (
            <UnlockCard
              course={course}
              signedIn={signedIn}
              offerBundle={offerBundle}
              checkoutEnabled={checkoutEnabled}
              title="This lesson is part of the full course"
            />
          )}
          {body.status === 'ready' && body.text != null && (
            <>
              <LessonBody source={body.text} />
              {signedIn && (
                <div className="mt-10 flex flex-wrap items-center gap-3 border-t pt-6">
                  <Button
                    size="lg"
                    variant={done ? 'secondary' : 'default'}
                    className="px-4"
                    onClick={toggle}
                    aria-pressed={done}
                  >
                    {done ? (
                      <CheckCircle2 data-icon="inline-start" />
                    ) : (
                      <Check data-icon="inline-start" />
                    )}
                    {done ? 'Finished' : 'Mark as finished'}
                  </Button>
                  {saveError != null && <p className="text-sm text-destructive">{saveError}</p>}
                </div>
              )}
            </>
          )}
        </>
      )}

      <nav className="mt-8 grid gap-3 sm:grid-cols-2" aria-label="Lessons">
        {prev != null ? (
          <Link
            to={lessonPath(course.id, prev.slug)}
            className="group rounded-xl border p-4 transition-colors hover:bg-accent/60"
          >
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <ArrowLeft className="size-3.5" /> Previous
            </span>
            <span className="mt-1 block font-medium">{prev.title}</span>
          </Link>
        ) : (
          <span />
        )}
        {next != null && (
          <Link
            to={lessonPath(course.id, next.slug)}
            className="group rounded-xl border p-4 text-right transition-colors hover:bg-accent/60"
          >
            <span className="flex items-center justify-end gap-1 text-xs text-muted-foreground">
              Next <ArrowRight className="size-3.5" />
            </span>
            <span className="mt-1 block font-medium">{next.title}</span>
          </Link>
        )}
      </nav>
    </CourseFrame>
  )
}
