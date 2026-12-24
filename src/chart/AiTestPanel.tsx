/**
 * Dev only (off by default, `?aitest=1` turns it on): mark the true answer for the open play and
 * download the AI test set. Everything stays on this computer.
 */
import { useState } from 'react'
import { Download, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { ExportFile } from '../film/exportFiles'
import {
  downloadTestSet,
  saveTrueAnswers,
  loadTrueAnswers,
  type TestPlay,
  type TrueAnswer,
} from './aiTestSet'
import type { ChartClip } from './chartClips'
import { packetForClip } from './playPackets'
import type { AutoStatus } from './useAutoCharting'

const NONE: TrueAnswer = { playType: null, snapRight: null }

export function AiTestPanel({
  gameId,
  gameTitle,
  clips,
  clip,
  status,
  fileFor,
}: {
  gameId: string
  gameTitle: string
  clips: readonly ChartClip[]
  clip: ChartClip | null
  status: ReadonlyMap<string, AutoStatus>
  fileFor: (c: ChartClip) => ExportFile | null
}) {
  const [answers, setAnswers] = useState(() => loadTrueAnswers(gameId))
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const mine = clip ? (answers[clip.id] ?? NONE) : NONE

  function mark(patch: Partial<TrueAnswer>) {
    if (!clip) return
    const next = { ...answers, [clip.id]: { ...mine, ...patch } }
    setAnswers(next)
    saveTrueAnswers(gameId, next)
  }

  async function exportSet() {
    setError(null)
    const plays: TestPlay[] = []
    try {
      let n = 0
      for (const c of clips) {
        n++
        setBusy(`Reading play ${n} of ${clips.length}`)
        const file = fileFor(c)
        const answer = answers[c.id] ?? null
        const base = { playId: c.id, playNumber: c.playNumber, answer }
        if (!file) {
          plays.push({ ...base, packet: null, reason: 'Video not open on this computer.' })
          continue
        }
        const packet = await packetForClip(c, file, status.get(c.id))
        plays.push(packet ? { ...base, packet } : { ...base, packet: null })
      }
      setBusy('Building the zip')
      await downloadTestSet(gameTitle, plays)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const pick = (on: boolean) => cn(on && 'border-primary bg-primary/10')
  return (
    <div
      className="grid gap-1.5 rounded-lg border border-dashed px-2.5 py-2"
      data-testid="ai-test-set"
    >
      <p className="text-xs font-medium">AI test set (dev)</p>
      {clip ? (
        <>
          <div className="flex flex-wrap gap-1" role="group" aria-label="True play type">
            {(['run', 'pass', 'kick'] as const).map((t) => (
              <Button
                key={t}
                size="sm"
                variant="outline"
                className={pick(mine.playType === t)}
                aria-pressed={mine.playType === t}
                onClick={() => mark({ playType: mine.playType === t ? null : t })}
              >
                {t[0]!.toUpperCase() + t.slice(1)}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Snap frame">
            {([true, false] as const).map((v) => (
              <Button
                key={String(v)}
                size="sm"
                variant="outline"
                className={pick(mine.snapRight === v)}
                aria-pressed={mine.snapRight === v}
                onClick={() => mark({ snapRight: mine.snapRight === v ? null : v })}
              >
                Snap {v ? 'right' : 'wrong'}
              </Button>
            ))}
          </div>
        </>
      ) : null}
      <Button size="sm" variant="ghost" disabled={busy != null} onClick={() => void exportSet()}>
        {busy ? <Loader2 className="animate-spin" /> : <Download />} {busy ?? 'Export AI test set'}
      </Button>
      <p className="text-xs text-muted-foreground tabular-nums">
        {Object.values(answers).filter((a) => a.playType != null).length} plays marked. Saves to
        this computer only.
      </p>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  )
}
