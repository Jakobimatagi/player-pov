// The course with no backend (local review and the demo): the outline, and the text of the
// free lessons only. Paid lesson text lives in the database and is never bundled.
import outline from '../../course/football-iq/outline.json'
import alignmentVocabulary from '../../course/football-iq/alignment-vocabulary.md?raw'
import downsDistanceClock from '../../course/football-iq/downs-distance-clock.md?raw'
import penaltiesThatCostGames from '../../course/football-iq/penalties-that-cost-games.md?raw'
import readingTheField from '../../course/football-iq/reading-the-field.md?raw'
import scoringDecisions from '../../course/football-iq/scoring-decisions.md?raw'
import type { CourseLesson } from '../data/course'
import type { CourseData } from './useCourse'

export const DEMO_BODIES: Record<string, string> = {
  'reading-the-field': readingTheField,
  'downs-distance-clock': downsDistanceClock,
  'scoring-decisions': scoringDecisions,
  'penalties-that-cost-games': penaltiesThatCostGames,
  'alignment-vocabulary': alignmentVocabulary,
}

interface OutlineLesson {
  slug: string
  title: string
  summary: string
  minutes: number
  free?: boolean
}

const lessons: CourseLesson[] = outline.modules.flatMap((mod, m) =>
  (mod.lessons as OutlineLesson[]).map((l, i) => ({
    slug: l.slug,
    modulePosition: m + 1,
    moduleTitle: mod.title,
    position: i + 1,
    title: l.title,
    summary: l.summary,
    minutes: l.minutes,
    free: l.free === true,
    // Every lesson is written; paid ones show locked, as they do for a Starter team.
    ready: true,
  })),
)

export const DEMO_COURSE: CourseData = { lessons, access: false, finished: [] }
