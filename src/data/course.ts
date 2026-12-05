import { supabase } from './supabase'

/** A lesson in the outline. Locked lessons are listed too; their text is not. */
export interface CourseLesson {
  slug: string
  modulePosition: number
  moduleTitle: string
  position: number
  title: string
  summary: string
  minutes: number
  free: boolean
  /** Written. False shows "Coming soon". */
  ready: boolean
}

function client() {
  if (supabase == null) throw new Error('supabase is not configured')
  return supabase
}

export async function listLessons(): Promise<CourseLesson[]> {
  const { data, error } = await client()
    .from('course_lessons')
    .select('*')
    .order('module_position')
    .order('position')
  if (error) throw new Error(error.message)
  return data.map((r) => ({
    slug: r.slug,
    modulePosition: r.module_position,
    moduleTitle: r.module_title,
    position: r.position,
    title: r.title,
    summary: r.summary,
    minutes: r.minutes,
    free: r.free,
    ready: r.ready,
  }))
}

/** True when the caller has bought the course. False when signed out. */
export async function getCourseAccess(): Promise<boolean> {
  const db = client()
  const { data: auth } = await db.auth.getSession()
  if (auth.session == null) return false
  const { data, error } = await db.rpc('course_access')
  if (error) throw new Error(error.message)
  return data === true
}

/** The lesson text, or null when the caller cannot read it (locked) or it is not written. */
export async function getLessonBody(slug: string): Promise<string | null> {
  const { data, error } = await client()
    .from('course_lesson_bodies')
    .select('body')
    .eq('slug', slug)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data?.body ?? null
}

/** Slugs the signed-in user has finished. Empty when signed out. */
export async function listFinished(): Promise<string[]> {
  const db = client()
  const { data: auth } = await db.auth.getSession()
  if (auth.session == null) return []
  const { data, error } = await db.from('course_progress').select('slug')
  if (error) throw new Error(error.message)
  return data.map((r) => r.slug)
}

export async function setFinished(slug: string, finished: boolean): Promise<void> {
  const db = client()
  const { error } = finished
    ? await db.from('course_progress').upsert({ slug }, { ignoreDuplicates: true })
    : await db.from('course_progress').delete().eq('slug', slug)
  if (error) throw new Error(error.message)
}
