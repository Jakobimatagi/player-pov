/**
 * The "Save results" file for the no-tap test: per play, which steps ran from the film and
 * which needed a person, what was named, the coach's fixes, and how well players were held.
 * Numbers only; no video.
 */
import type { ChartClip } from './chartClips'
import type { AutoStatus } from './useAutoCharting'

export function autoResultsFile(
  title: string,
  clips: readonly ChartClip[],
  status: ReadonlyMap<string, AutoStatus>,
) {
  const plays = clips.flatMap((c): Record<string, unknown>[] => {
    const s = status.get(c.id)
    if (s == null || s.state === 'queued' || s.state === 'running') return []
    if (s.state === 'failed') return [{ play: c.playNumber, failed: s.message }]
    if (s.state === 'skipped') return [{ play: c.playNumber, skipped: s.message }]
    const saved = s.saved
    const tracks = s.state === 'done' ? s.run.tracks : null
    const end = tracks
      ? Math.max(0, ...tracks.players.map((p) => (p.points.at(-1)?.t ?? 0) - tracks.t0))
      : 0
    const held = tracks
      ? tracks.players.filter((p) => {
          const lost = p.lost.reduce((a, l) => a + (l.to - l.from), 0)
          return lost <= 0.5
        }).length
      : 0
    return [
      {
        play: c.playNumber,
        steps: saved.steps,
        stoppedAt: saved.stoppedAt ?? null,
        formation: saved.chart?.formation ?? null,
        personnel: saved.chart?.personnel ?? null,
        playType: saved.chart?.playType ?? null,
        playTypeConfidence: saved.chart?.playTypeConfidence ?? null,
        routes:
          saved.chart?.players
            .filter((p) => p.route)
            .map((p) => ({
              role: p.role,
              side: p.side,
              route: p.route,
              confidence: p.routeConfidence,
            })) ?? [],
        corrections: saved.corrections,
        notes: saved.notes,
        players: tracks?.players.length ?? 0,
        playersHeldWholePlay: held,
        seconds: Math.round(end * 10) / 10,
      },
    ]
  })
  return {
    format: 'scheme-hq-auto-chart',
    version: 1,
    game: title,
    savedAt: new Date().toISOString(),
    plays,
  }
}
