/**
 * "Chart every play": run the no-tap pipeline (`film/autoPlay.ts`) over every clip of the game,
 * one after another with one detector, and save what it found with each clip (`clip_tracks`),
 * so the coach only opens each play to check it. A play that stops for a tap is marked with
 * the step, and the coach does that one step when they open it.
 */
import { useEffect, useRef, useState } from 'react'
import { saveClipTracks, type StoredAuto } from '../data/clipTracks'
import type { ExportFile } from '../film/exportFiles'
import {
  autoPlay,
  hexColor,
  NeedsTap,
  SkipPlay,
  type AutoPlay,
  type TeamColors,
} from '../film/autoPlay'
import type { GameColors } from '../film/gameColors'
import { fieldConfig, type FieldConfig } from '../field/fieldConfig'
import type { Mat3 } from '../vision/calibrate'
import type { Detector } from '../vision/detector'
import { encodeTracks } from '../vision/trackStore'
import type { ChartClip } from './chartClips'

export type AutoStatus =
  | { state: 'queued' }
  | { state: 'running'; t: number }
  | { state: 'done'; run: AutoPlay; saved: StoredAuto }
  | { state: 'needs'; saved: StoredAuto; message: string; partial: NeedsTap['partial'] }
  | { state: 'skipped'; message: string; kind: SkipPlay['kind']; partial: SkipPlay['partial'] }
  | { state: 'failed'; message: string }

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback)

export function storedFromRun(run: AutoPlay): StoredAuto {
  return {
    chart: run.chart,
    steps: run.steps,
    notes: run.notes,
    oursOn: run.oursOn,
    corrections: [],
    snapT: run.snapT,
  }
}

export function teamColors(c: GameColors | null): TeamColors | null {
  if (!c) return null
  const ours = hexColor(c.ours)
  const theirs = hexColor(c.theirs)
  return ours && theirs ? { ours, theirs } : null
}

export function useAutoCharting({
  clips,
  fileFor,
  cfg,
  teamId,
  demo,
  colors,
}: {
  clips: readonly ChartClip[]
  /** The Wide (or first) angle's file for a clip, when it can be opened on this computer. */
  fileFor: (clip: ChartClip) => ExportFile | null
  cfg: FieldConfig
  teamId: string | null
  demo: boolean
  /** The game's jersey colours, from the game or this computer. */
  colors: TeamColors | null
}) {
  const [status, setStatus] = useState<ReadonlyMap<string, AutoStatus>>(new Map())
  const [running, setRunning] = useState(false)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])

  const set = (id: string, s: AutoStatus) =>
    setStatus((m) => {
      const next = new Map(m)
      next.set(id, s)
      return next
    })

  async function runAll(only?: readonly ChartClip[]) {
    const todo = (only ?? clips).filter((c) => fileFor(c) != null)
    if (todo.length === 0) return
    const controller = new AbortController()
    abort.current = controller
    setRunning(true)
    for (const c of todo) set(c.id, { state: 'queued' })
    let detector: Detector | null = null
    let previousH: Mat3 | null = null
    // Hash marks: the game's pick, then what the film showed on the plays before.
    let field = cfg
    try {
      const [{ createDetector }, { sampleFrames }] = await Promise.all([
        import('../vision/detector'),
        import('../vision/decode'),
      ])
      detector = createDetector()
      await detector.init()
      for (const c of todo) {
        if (controller.signal.aborted) break
        const file = fileFor(c)!
        set(c.id, { state: 'running', t: 0 })
        try {
          const blob = await file.open()
          const run = await autoPlay({
            frames: sampleFrames(blob, { signal: controller.signal }),
            reopen: () => sampleFrames(blob, { signal: controller.signal }),
            detector,
            cfg: field,
            colors,
            snapT: c.snapMs != null ? c.snapMs / 1000 : null,
            previousH,
            onProgress: (t) => set(c.id, { state: 'running', t }),
          })
          previousH = run.H0
          field = fieldConfig(run.hashRule)
          const saved = storedFromRun(run)
          if (!demo && teamId) {
            let tracks = null
            try {
              tracks = encodeTracks(run.tracks)
            } catch {
              // Too long to store: the labels still save.
            }
            await saveClipTracks({
              clipId: c.id,
              teamId,
              homography: run.H0,
              chart: { angle: 'Wide', snap: run.spot, auto: saved },
              tracks,
            }).catch(() => {})
          }
          set(c.id, { state: 'done', run, saved })
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') break
          if (err instanceof SkipPlay) {
            set(c.id, {
              state: 'skipped',
              message: err.message,
              kind: err.kind,
              partial: err.partial,
            })
            continue
          }
          if (err instanceof NeedsTap) {
            const saved: StoredAuto = {
              chart: null,
              steps: {},
              stoppedAt: err.step,
              notes: [err.message],
              oursOn: null,
              corrections: [],
            }
            set(c.id, { state: 'needs', saved, message: err.message, partial: err.partial })
          } else {
            set(c.id, { state: 'failed', message: message(err, 'Charting this play failed.') })
          }
        }
      }
    } catch (err) {
      for (const c of todo) {
        setStatus((m) =>
          m.get(c.id)?.state === 'queued'
            ? new Map(m).set(c.id, {
                state: 'failed',
                message: message(err, 'The player finder could not start.'),
              })
            : m,
        )
      }
    } finally {
      detector?.terminate()
      abort.current = null
      setRunning(false)
    }
  }

  return {
    status,
    running,
    runAll,
    stop: () => abort.current?.abort(),
  }
}
