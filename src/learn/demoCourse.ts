// The courses with no backend (local review and the demo): the outlines, and the text of the
// free lessons only. Paid lesson text lives in the database and is never bundled.
import fundamentalsOutline from '../../course/football-fundamentals/outline.json'
import athleticStanceAndGetOff from '../../course/football-fundamentals/athletic-stance-and-get-off.md?raw'
import padLevelAndLeverage from '../../course/football-fundamentals/pad-level-and-leverage.md?raw'
import shoulderTackling from '../../course/football-fundamentals/shoulder-tackling.md?raw'
import pursuitAngles from '../../course/football-fundamentals/pursuit-angles.md?raw'
import ballSecurity from '../../course/football-fundamentals/ball-security.md?raw'
import iqOutline from '../../course/football-iq/outline.json'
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
  'athletic-stance-and-get-off': athleticStanceAndGetOff,
  'pad-level-and-leverage': padLevelAndLeverage,
  'shoulder-tackling': shoulderTackling,
  'pursuit-angles': pursuitAngles,
  'ball-security': ballSecurity,
}

interface OutlineLesson {
  slug: string
  title: string
  summary: string
  minutes: number
  free?: boolean
}

interface Outline {
  modules: { title: string; lessons: OutlineLesson[] }[]
}

function lessonsOf(course: string, outline: Outline): CourseLesson[] {
  return outline.modules.flatMap((mod, m) =>
    mod.lessons.map((l, i) => ({
      course,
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
}

const DEMO_LESSONS: Record<string, CourseLesson[]> = {
  'football-iq': lessonsOf('football-iq', iqOutline),
  'football-fundamentals': lessonsOf('football-fundamentals', fundamentalsOutline),
}

/** A course as a signed-out reader sees it. Unknown ids have no lessons. */
export function demoCourse(course: string): CourseData {
  return { lessons: DEMO_LESSONS[course] ?? [], access: false, owned: [], finished: [] }
}

/** Every demo lesson, across courses (tests). */
export const DEMO_ALL_LESSONS: CourseLesson[] = Object.values(DEMO_LESSONS).flat()
