import type { CourseLesson } from '../data/course'

export const COURSE_TITLE = 'Football IQ'
export const COURSE_TAGLINE =
  'Learn the language your coaches use, so the playbook makes sense the first time.'

/**
 * True while the reader's team role is still being read (the session, then its membership).
 * Until then the course frame can't tell a coach (sidebar) from a player (plain header).
 */
export function roleLoading(snap: {
  ready: boolean
  session: unknown
  membershipLoaded: boolean
}): boolean {
  return !snap.ready || (snap.session != null && !snap.membershipLoaded)
}

export interface CourseModule {
  position: number
  title: string
  lessons: CourseLesson[]
}

/** Lessons grouped by module, in order. */
export function groupModules(lessons: readonly CourseLesson[]): CourseModule[] {
  const sorted = [...lessons].sort(
    (a, b) => a.modulePosition - b.modulePosition || a.position - b.position,
  )
  const modules: CourseModule[] = []
  for (const lesson of sorted) {
    let mod = modules[modules.length - 1]
    if (mod?.position !== lesson.modulePosition) {
      mod = { position: lesson.modulePosition, title: lesson.moduleTitle, lessons: [] }
      modules.push(mod)
    }
    mod.lessons.push(lesson)
  }
  return modules
}

export type LessonState = 'done' | 'open' | 'locked' | 'soon'

export function lessonState(
  lesson: CourseLesson,
  access: boolean,
  finished: ReadonlySet<string>,
): LessonState {
  if (!lesson.ready) return 'soon'
  if (!lesson.free && !access) return 'locked'
  return finished.has(lesson.slug) ? 'done' : 'open'
}

/** The first lesson the user can open and has not finished, for the "Continue" button. */
export function nextLesson(
  lessons: readonly CourseLesson[],
  access: boolean,
  finished: ReadonlySet<string>,
): CourseLesson | null {
  return (
    groupModules(lessons)
      .flatMap((m) => m.lessons)
      .find((l) => lessonState(l, access, finished) === 'open') ?? null
  )
}

/** Finished lessons out of the written ones the user can open. */
export function progress(
  lessons: readonly CourseLesson[],
  access: boolean,
  finished: ReadonlySet<string>,
): { done: number; total: number; percent: number } {
  const open = lessons.filter((l) => l.ready && (l.free || access))
  const done = open.filter((l) => finished.has(l.slug)).length
  const total = open.length
  return { done, total, percent: total === 0 ? 0 : Math.round((done / total) * 100) }
}

/** The lessons either side of this one, across modules. */
export function neighbours(
  lessons: readonly CourseLesson[],
  slug: string,
): { prev: CourseLesson | null; next: CourseLesson | null } {
  const flat = groupModules(lessons).flatMap((m) => m.lessons)
  const i = flat.findIndex((l) => l.slug === slug)
  if (i < 0) return { prev: null, next: null }
  return { prev: flat[i - 1] ?? null, next: flat[i + 1] ?? null }
}

/** The one-time price, as Stripe charges it (lookup key course_football_iq). */
export const COURSE_PRICE = '$29'

export type UnlockAction =
  | { kind: 'sign-in'; to: string; label: string }
  | { kind: 'buy'; label: string }
  | { kind: 'soon'; label: string }

/** What the locked message says and what its button does. */
export function unlockCall(
  signedIn: boolean,
  checkoutEnabled: boolean,
): { text: string; action: UnlockAction } {
  const text = `Module 1 is free. Every other lesson unlocks with a one-time ${COURSE_PRICE} purchase. It is yours for good, on any team or none.`
  if (!checkoutEnabled) {
    return { text, action: { kind: 'soon', label: 'Coming soon' } }
  }
  if (!signedIn) {
    return {
      text,
      action: { kind: 'sign-in', to: '/login?next=%2Flearn', label: 'Sign in to buy' },
    }
  }
  return { text, action: { kind: 'buy', label: `Buy the course · ${COURSE_PRICE}` } }
}

export type PurchaseReturn = 'success' | 'canceled' | null

/** Stripe sends the buyer back to /learn?purchase=success or ?purchase=canceled. */
export function purchaseReturn(search: string): PurchaseReturn {
  const value = new URLSearchParams(search).get('purchase')
  return value === 'success' || value === 'canceled' ? value : null
}
