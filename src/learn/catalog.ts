// The courses on /learn, in catalog order (course/courses.json). Titles, taglines and
// outlines are public; lesson text is not here.
import order from '../../course/courses.json'
import fundamentals from '../../course/football-fundamentals/outline.json'
import iq from '../../course/football-iq/outline.json'
import type { CourseProduct } from '../data/billing'

export interface CatalogCourse {
  id: string
  title: string
  tagline: string
  /** What a checkout for this course alone sells. */
  product: CourseProduct
}

const OUTLINES: Record<string, { title: string; tagline: string }> = {
  'football-iq': iq,
  'football-fundamentals': fundamentals,
}

export const COURSES: readonly CatalogCourse[] = (order as string[]).map((id) => {
  const outline = OUTLINES[id]
  if (outline == null) throw new Error(`No outline imported for course ${id}`)
  return {
    id,
    title: outline.title,
    tagline: outline.tagline,
    product: id.replaceAll('-', '_') as CourseProduct,
  }
})

export function findCourse(id: string | undefined): CatalogCourse | null {
  return COURSES.find((c) => c.id === id) ?? null
}

/** Old links were /learn/<slug> when Football IQ was the only course. */
const LEGACY_SLUGS: ReadonlySet<string> = new Set(
  iq.modules.flatMap((m) => m.lessons.map((l) => l.slug)),
)

export function isLegacyLessonSlug(slug: string | undefined): boolean {
  return slug != null && LEGACY_SLUGS.has(slug)
}

/** One-time prices, as Stripe charges them (lookup keys course_<id>, course_bundle). */
export const COURSE_PRICE = '$29'
export const BUNDLE_PRICE = '$45'

export const coursePath = (course: string) => `/learn/${course}`
export const lessonPath = (course: string, slug: string) => `/learn/${course}/${slug}`
