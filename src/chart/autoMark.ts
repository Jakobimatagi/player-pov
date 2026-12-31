/** The mark each play carries in the list: from this visit's run, else from an earlier one. Pure. */
import type { SavedChart } from '../data/clipTracks'
import { SURE_SNAP } from '../film/autoPlay'
import type { AutoOutcome } from './autoResume'
import type { AutoStatus } from './useAutoCharting'

export type AutoMark =
  'busy' | 'charted' | 'check' | 'unsaved' | 'needs' | 'kick' | 'noplay' | 'failed'

const chartedMark = (chart: SavedChart): AutoMark =>
  (chart.snapConfidence != null && chart.snapConfidence < SURE_SNAP) || chart.kickGuess
    ? 'check'
    : 'charted'

export function autoMark(
  status: AutoStatus | undefined,
  saved: SavedChart | undefined,
  outcome: AutoOutcome | undefined,
): AutoMark | null {
  if (status?.state === 'running') return 'busy'
  // A stopped run leaves plays queued; one charted earlier keeps its mark.
  if (status?.state === 'done') {
    if (status.saveError) return 'unsaved'
    return chartedMark({
      snapConfidence: status.run.snapConfidence,
      kickGuess: status.run.kickGuess ?? null,
    })
  }
  if (status?.state === 'needs') return 'needs'
  if (status?.state === 'skipped') return status.kind === 'no play' ? 'noplay' : 'kick'
  if (saved) return chartedMark(saved)
  if (status?.state === 'failed') return 'failed'
  if (status?.state === 'queued') return 'busy'
  if (outcome) {
    if (outcome.state === 'needs') return 'needs'
    return outcome.kind === 'no play' ? 'noplay' : 'kick'
  }
  return null
}
