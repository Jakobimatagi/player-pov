import type { CourseLesson } from '../data/course'
import type { TeamRole } from '../data/database.types'

export const COURSE_TITLE = 'Football IQ'
export const COURSE_TAGLINE =
  'Learn the language your coaches use, so the playbook makes sense the first time.'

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

/** What the locked message says and where its button goes. */
export function unlockCall(
  role: TeamRole | null,
  signedIn: boolean,
): { text: string; action: { to: string; label: string } | null } {
  if (!signedIn) {
    return {
      text: 'Module 1 is free to read. The full course comes with the Team and Program plans, for every coach and player on the team.',
      action: { to: '/login?next=%2Flearn', label: 'Sign in' },
    }
  }
  if (role === 'head_coach') {
    return {
      text: 'The full course comes with the Team and Program plans, for every coach and player on your team.',
      action: { to: '/team/billing', label: 'See plans' },
    }
  }
  return {
    text: 'The full course comes with the Team and Program plans. Ask your head coach to upgrade, and every coach and player on the team gets it.',
    action: null,
  }
}
