/**
 * Packets for the plays "Chart every play" went through: the code's findings for each (from a
 * finished run, a stop for a tap or a skip as a kick) and, in the browser, the frames. A play
 * needs a known snap to have a packet; a play that stopped before the snap was found has none.
 */
import type { ExportFile } from '../film/exportFiles'
import {
  buildPlayPacket,
  findingsFrom,
  type PacketFindings,
  type PlayPacket,
} from '../film/playPacket'
import type { ChartClip } from './chartClips'
import type { AutoStatus } from './useAutoCharting'

export function findingsForStatus(status: AutoStatus | undefined): PacketFindings | null {
  if (status == null) return null
  if (status.state === 'done') {
    const { run } = status
    return findingsFrom({
      status: 'charted',
      snapT: run.snapT,
      hashRule: run.hashRule,
      spot: run.spot,
      seeds: run.seeds,
      chart: run.chart,
      notes: run.notes,
    })
  }
  if (status.state === 'needs') {
    const p = status.partial
    if (p.snapT == null) return null
    return findingsFrom({
      status: 'needs tap',
      snapT: p.snapT,
      stoppedAt: status.saved.stoppedAt ?? null,
      hashRule: p.hashRule ?? null,
      notes: status.saved.notes,
    })
  }
  if (status.state === 'skipped') {
    const p = status.partial
    if (p.snapT == null) return null
    return findingsFrom({
      status: 'skipped',
      snapT: p.snapT,
      skippedAs: status.kind,
      hashRule: p.hashRule ?? null,
      spot: p.spot ?? null,
      notes: [status.message],
    })
  }
  return null
}

/** Where the run's field and ball are known, for the line crop. */
function cropInputs(status: AutoStatus) {
  if (status.state === 'done') return { H0: status.run.H0, spot: status.run.spot }
  if (status.state === 'needs' || status.state === 'skipped') {
    const p = status.partial
    return { H0: p.H0 ?? null, spot: 'spot' in p ? (p.spot ?? null) : null }
  }
  return { H0: null, spot: null }
}

/** Read the clip and build its packet. Null when the play has no known snap. */
export async function packetForClip(
  clip: ChartClip,
  file: ExportFile,
  status: AutoStatus | undefined,
  signal?: AbortSignal,
): Promise<PlayPacket | null> {
  const findings = findingsForStatus(status)
  if (findings == null || status == null) return null
  const { sampleFrames } = await import('../vision/decode')
  const blob = await file.open()
  return buildPlayPacket({
    frames: sampleFrames(blob, signal ? { signal } : {}),
    duration: (clip.endMs - clip.startMs) / 1000,
    findings,
    ...cropInputs(status),
  })
}
