import { useCallback, useEffect, useState } from 'react'
import {
  getCourseAccess,
  listFinished,
  listLessons,
  setFinished,
  type CourseLesson,
} from '../data/course'
import { supabase } from '../data/supabase'
import { demoCourse } from './demoCourse'

export interface CourseData {
  lessons: CourseLesson[]
  /** The caller can read every lesson of this course. */
  access: boolean
  /** Every course the caller can read in full, for the bundle offer. Empty when signed out. */
  owned?: string[]
  finished: string[]
}

export type CourseLoad =
  { status: 'loading' } | { status: 'error'; text: string } | { status: 'ready'; data: CourseData }

/**
 * One course's outline, whether the caller has all of it, and what they have finished.
 * `initial` renders without fetching (tests and fixtures). Reloads when `sessionKey` changes,
 * so signing in or out refreshes access.
 */
export function useCourse(course: string, sessionKey: string | null, initial?: CourseData) {
  const [generation, setGeneration] = useState(0)
  /** Fetches again, keeping the current page on screen meanwhile (after a purchase). */
  const reload = useCallback(() => setGeneration((n) => n + 1), [])
  const [load, setLoad] = useState<CourseLoad>(() =>
    initial != null
      ? { status: 'ready', data: initial }
      : supabase == null
        ? { status: 'ready', data: demoCourse(course) }
        : { status: 'loading' },
  )

  useEffect(() => {
    if (initial != null || supabase == null) return
    let live = true
    Promise.all([listLessons(course), getCourseAccess(), listFinished()])
      .then(([lessons, owned, finished]) => {
        const access = owned.includes(course)
        if (live) setLoad({ status: 'ready', data: { lessons, access, owned, finished } })
      })
      .catch((err: unknown) => {
        if (live) {
          setLoad({
            status: 'error',
            text: err instanceof Error ? err.message : 'Could not load the course',
          })
        }
      })
    return () => {
      live = false
    }
  }, [course, initial, sessionKey, generation])

  /** Marks a lesson finished or not, updating the page before the save returns. */
  const toggleFinished = useCallback(async (slug: string, done: boolean) => {
    const apply = (on: boolean) =>
      setLoad((prev) => {
        if (prev.status !== 'ready') return prev
        const rest = prev.data.finished.filter((s) => s !== slug)
        return { status: 'ready', data: { ...prev.data, finished: on ? [...rest, slug] : rest } }
      })
    apply(done)
    if (supabase == null) return
    try {
      await setFinished(slug, done)
    } catch (err) {
      apply(!done)
      throw err
    }
  }, [])

  return { load, toggleFinished, reload }
}
