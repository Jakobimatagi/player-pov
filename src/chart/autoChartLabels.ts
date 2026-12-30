/** Labels for the no-tap chart: the coach's corrections over what was found, and names. */
import type { StoredAuto } from '../data/clipTracks'
import type { AutoChart, ChartCorrection } from '../vision/autoChart'
import { breakdownYardLine } from '../vision/yardAnchor'
import type { FilmSide } from '../data/database.types'

/** The label as it stands after the coach's corrections. */
export function corrected(
  auto: StoredAuto,
  field: ChartCorrection['field'],
  id?: string,
): string | null {
  const fix = [...auto.corrections].reverse().find((c) => c.field === field && c.id === id)
  return fix?.coach ?? null
}

export function withCorrection(auto: StoredAuto, fix: ChartCorrection): StoredAuto {
  const rest = auto.corrections.filter((c) => !(c.field === fix.field && c.id === fix.id))
  return { ...auto, corrections: fix.coach === fix.auto ? rest : [...rest, fix] }
}

/** "WR left, outside" style names for the players a chart lists. */
export function playerName(id: string, chart: AutoChart): string {
  const p = chart.players.find((q) => q.id === id)
  if (!p) return id
  const same = chart.players
    .filter((q) => q.role === p.role && q.side === p.side)
    .sort((a, b) => Math.abs(b.align.dy) - Math.abs(a.align.dy))
  const n = same.indexOf(p)
  const where =
    same.length > 1
      ? n === 0
        ? ', outside'
        : n === same.length - 1
          ? ', inside'
          : `, #${n + 1}`
      : ''
  return `${p.role} ${p.side}${where}`
}

/**
 * The line of scrimmage to put on the play, 0 to 100 from the offense's own goal line: the
 * coach's, then the film's when it told the yard lines apart, then the coach's own breakdown.
 * Null leaves the field fit's number, which may be off by 5-yard steps.
 */
export function losYardLine(
  auto: StoredAuto | null,
  clip: { yardLine: number | null; side: FilmSide | null },
): number | null {
  const fix = auto ? corrected(auto, 'yardLine') : null
  if (fix != null && fix !== '' && Number.isFinite(Number(fix))) return Number(fix)
  if (auto?.yard?.from) return auto.yard.line
  return breakdownYardLine(clip.yardLine, clip.side)
}
