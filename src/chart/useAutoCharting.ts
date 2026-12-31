/**
 * "Chart every play": run the no-tap pipeline (`film/autoPlay.ts`) over every clip of the game,
 * one after another with one detector, and save what it found with each clip (`clip_tracks`),
 * so the coach only opens each play to check it. A play that stops for a tap is marked with
 * the step, and the coach does that one step when they open it.
 */
import { useEffect, useRef, useState } from 'react'
import { saveClipAi, saveClipTracks, type StoredAi, type StoredAuto } from '../data/clipTracks'
import { AI_SCHEMA_VERSION, parseAiResponse, type PlayReader } from '../film/aiPass'
import { aiQueue, type AiQueue } from '../film/aiQueue'
import { combineAnswers, type Combined } from '../film/combineAnswers'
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
import { yardLineOf } from '../vision/yardAnchor'
import type { ChartClip } from './chartClips'
import { findingsForStatus, packetForClip } from './playPackets'

export type AutoStatus =
  | { state: 'queued' }
  | { state: 'running'; t: number }
  /** `saveError`: charted, but the result could not be saved, so a reload would lose it. */
  | { state: 'done'; run: AutoPlay; saved: StoredAuto; saveError?: string }
  | { state: 'needs'; saved: StoredAuto; message: string; partial: NeedsTap['partial'] }
  | { state: 'skipped'; message: string; kind: SkipPlay['kind']; partial: SkipPlay['partial'] }
  | { state: 'failed'; message: string }

/** A model's second look at one play. Never changes the code's own chart. */
export type AiStatus =
  | { state: 'reading' }
  | { state: 'done'; ai: StoredAi; combined: Combined }
  | { state: 'failed'; message: string }

/** A model reader and the name it answers under, for StoredAi. */
export interface AiReaderConfig {
  reader: PlayReader
  model: string
  timeoutMs?: number
}

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback)

export function storedFromRun(run: AutoPlay): StoredAuto {
  return {
    chart: run.chart,
    steps: run.steps,
    notes: run.notes,
    oursOn: run.oursOn,
    corrections: [],
    snapT: run.snapT,
    snapConfidence: run.snapConfidence,
    kickGuess: run.kickGuess,
    yard: { line: yardLineOf(run.spot), from: run.yardFrom },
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
  ai = null,
  onSettled,
}: {
  clips: readonly ChartClip[]
  /** The Wide (or first) angle's file for a clip, when it can be opened on this computer. */
  fileFor: (clip: ChartClip) => ExportFile | null
  cfg: FieldConfig
  teamId: string | null
  demo: boolean
  /** The game's jersey colours, from the game or this computer. */
  colors: TeamColors | null
  /**
   * A model that takes a second look at each play after the code has charted it. Null (the
   * default) runs no model and leaves everything as before. See `film/aiPass.ts`.
   */
  ai?: AiReaderConfig | null
  /**
   * A play finished, stopped for a tap or was skipped, with the snap the film found when it
   * found one: the page sets the clip's snap and remembers how the play came out.
   */
  onSettled?: (clip: ChartClip, snapT: number | null, status: AutoStatus) => void
}) {
  const [status, setStatus] = useState<ReadonlyMap<string, AutoStatus>>(new Map())
  const [aiStatus, setAiStatus] = useState<ReadonlyMap<string, AiStatus>>(new Map())
  const [running, setRunning] = useState(false)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])

  const set = (id: string, s: AutoStatus) =>
    setStatus((m) => {
      const next = new Map(m)
      next.set(id, s)
      return next
    })

  const setAi = (id: string, s: AiStatus) =>
    setAiStatus((m) => {
      const next = new Map(m)
      next.set(id, s)
      return next
    })

  /**
   * Second look by the model, queued so the next play's charting doesn't wait for it. Whatever
   * happens here, the code's chart in `status` stays as it is.
   */
  function readWithAi(
    queue: AiQueue,
    config: AiReaderConfig,
    c: ChartClip,
    file: ExportFile,
    s: AutoStatus,
  ) {
    const findings = findingsForStatus(s)
    if (findings == null) return
    setAi(c.id, { state: 'reading' })
    void queue
      .add(async (signal) => {
        const packet = await packetForClip(c, file, s, signal)
        if (packet == null) throw new Error('No packet for this play.')
        const answer = await config.reader.read(
          { playId: c.id, schemaVersion: AI_SCHEMA_VERSION, packet },
          signal,
        )
        return parseAiResponse(answer)
      })
      .then(async (res) => {
        if (!res.ok) {
          setAi(c.id, { state: 'failed', message: res.error })
          return
        }
        const stored: StoredAi = {
          model: config.model,
          at: new Date().toISOString(),
          response: res.value,
        }
        const combined = combineAnswers({
          code: {
            status: findings.status,
            playType: findings.playType,
            skippedAs: findings.skippedAs,
          },
          ai: res.value,
          corrections: s.state === 'done' ? s.saved.corrections : [],
        })
        setAi(c.id, { state: 'done', ai: stored, combined })
        if (s.state === 'done' && !demo && teamId) {
          await saveClipAi({ clipId: c.id, teamId, ai: stored }).catch(() => {})
        }
      })
  }

  async function runAll(only?: readonly ChartClip[]) {
    const todo = (only ?? clips).filter((c) => fileFor(c) != null)
    if (todo.length === 0) return
    const controller = new AbortController()
    abort.current = controller
    setRunning(true)
    for (const c of todo) set(c.id, { state: 'queued' })
    let detector: Detector | null = null
    let previousH: Mat3 | null = null
    let previousKnown = false
    // Hash marks: the game's pick, then what the film showed on the plays before.
    let field = cfg
    const queue = ai ? aiQueue({ signal: controller.signal, timeoutMs: ai.timeoutMs }) : null
    const afterRun = (c: ChartClip, file: ExportFile, s: AutoStatus) => {
      set(c.id, s)
      onSettled?.(
        c,
        s.state === 'done'
          ? s.run.snapT
          : s.state === 'needs' || s.state === 'skipped'
            ? (s.partial.snapT ?? null)
            : null,
        s,
      )
      if (queue && ai) readWithAi(queue, ai, c, file, s)
    }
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
        // Special teams in the coach's own breakdown: skipped before any work (a later version
        // charts them). "This is a normal play" on the play still charts it.
        if (c.side === 'special' || c.side === 'kick') {
          const skip = new SkipPlay('special teams')
          afterRun(c, file, {
            state: 'skipped',
            message: skip.message,
            kind: skip.kind,
            partial: {},
          })
          continue
        }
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
            previousKnown,
            onProgress: (t) => set(c.id, { state: 'running', t }),
          })
          previousH = run.H0
          previousKnown = run.yardFrom != null
          field = fieldConfig(run.hashRule)
          const saved = storedFromRun(run)
          let saveError: string | undefined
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
            }).catch((err: unknown) => {
              saveError = message(err, 'Could not save this chart.')
            })
          }
          afterRun(c, file, { state: 'done', run, saved, ...(saveError ? { saveError } : {}) })
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') break
          if (err instanceof SkipPlay) {
            afterRun(c, file, {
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
            afterRun(c, file, {
              state: 'needs',
              saved,
              message: err.message,
              partial: err.partial,
            })
          } else {
            set(c.id, { state: 'failed', message: message(err, 'Charting this play failed.') })
          }
        }
      }
      // Let the model's looks finish (or stop) before the run counts as over.
      await queue?.idle()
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
    /** The model's second looks, by clip. Empty when no reader is passed in. */
    aiStatus,
    running,
    runAll,
    stop: () => abort.current?.abort(),
  }
}
