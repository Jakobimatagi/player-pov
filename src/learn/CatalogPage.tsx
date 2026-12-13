import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link, Navigate, useLocation } from 'react-router'
import { ChevronRight, GraduationCap } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { accountLabel } from '@/lib/account'
import { getAuthSnap, startAuth, subscribeAuth } from '../auth/session'
import { getCourseAccess } from '../data/course'
import type { TeamRole } from '../data/database.types'
import { supabase } from '../data/supabase'
import { BUNDLE_PRICE, COURSE_PRICE, COURSES, coursePath } from './catalog'
import { CourseFrame } from './CourseFrame'
import { purchaseReturn, roleLoading } from './courseView'

/**
 * /learn: every course, with what the reader already has. Stripe used to send Football IQ
 * buyers back here, so a ?purchase= return goes on to that course's page.
 */
export function CatalogPage({
  owned: ownedProp,
  role: roleProp,
}: {
  /** Renders without fetching (tests). */
  owned?: string[]
  role?: TeamRole | null
}) {
  const { search } = useLocation()
  const snap = useSyncExternalStore(subscribeAuth, getAuthSnap, getAuthSnap)
  useEffect(() => {
    startAuth()
  }, [])
  const role = roleProp !== undefined ? roleProp : roleLoading(snap) ? undefined : snap.role
  const account = accountLabel(snap.session?.user.email, supabase == null ? 'Account' : null)
  const userId = snap.session?.user.id ?? null
  const [fetched, setFetched] = useState<{ key: string | null; owned: string[] } | null>(null)

  useEffect(() => {
    if (ownedProp !== undefined || supabase == null) return
    let live = true
    getCourseAccess()
      .catch((): string[] => [])
      .then((owned) => live && setFetched({ key: userId, owned }))
    return () => {
      live = false
    }
  }, [ownedProp, userId])

  if (purchaseReturn(search) != null) {
    return <Navigate to={`${coursePath('football-iq')}${search}`} replace />
  }

  const owned = new Set(ownedProp ?? (fetched?.key === userId ? fetched.owned : []))
  const hasAll = COURSES.every((c) => owned.has(c.id))

  return (
    <CourseFrame role={role} account={account} title="Courses" eyebrow="Learn">
      <div className="space-y-4">
        <ul className="space-y-3">
          {COURSES.map((course) => (
            <li key={course.id}>
              <Link
                to={coursePath(course.id)}
                className="group flex items-center gap-4 rounded-xl border bg-card p-5 transition-colors outline-none hover:border-foreground/20 hover:bg-accent/60 focus-visible:focus-ring"
              >
                <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
                  <GraduationCap className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{course.title}</span>
                    {owned.has(course.id) ? (
                      <Badge variant="secondary">Yours</Badge>
                    ) : (
                      <Badge variant="outline">{`Module 1 free · ${COURSE_PRICE}`}</Badge>
                    )}
                  </span>
                  <span className="mt-1 block text-sm text-muted-foreground">{course.tagline}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </Link>
            </li>
          ))}
        </ul>
        {!hasAll && (
          <p className="text-sm text-muted-foreground">
            {`Each course is a one-time ${COURSE_PRICE} purchase, or ${BUNDLE_PRICE} for both.`}{' '}
            Coaches on a Team or Program plan, and players on a Program plan, get every course with
            the plan.
          </p>
        )}
      </div>
    </CourseFrame>
  )
}
