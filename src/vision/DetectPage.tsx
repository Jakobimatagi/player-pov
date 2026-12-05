/**
 * /dev/detect: run player detection on a clip from this computer and time it (issue #101).
 * Nothing is uploaded. The numbers it prints are the ones `docs/perf.md` asks for: wall time for
 * the clip, per-frame model time, and main-thread long tasks (> 50 ms; the gate is none > 100 ms).
 */
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Button } from '@/components/ui/button'
import { perfRow, summariseRun, type RunSample, type RunSummary } from './bench'
import { sampleFrames } from './decode'
import { MODELS, type FrameDetections, type ModelId } from './detection'
import { createDetector, type Detector } from './detector'
import type { BackendPreference, ReadyResponse } from './protocol'

const SELECT =
  'h-8 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:focus-ring dark:bg-control/30'

type Status =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'running'; done: number }
  | { kind: 'done' }
  | { kind: 'error'; message: string }

interface Run {
  model: ModelId
  ready: ReadyResponse
  path: 'webcodecs' | 'video'
  frames: FrameDetections[]
  summary: RunSummary
  clipSeconds: number
}

/** Collect main-thread long tasks while `fn` runs (Chromium only; empty elsewhere). */
function watchLongTasks(): { stop(): number[] } {
  const durations: number[] = []
  let observer: PerformanceObserver | null = null
  try {
    observer = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) durations.push(e.duration)
    })
    observer.observe({ type: 'longtask', buffered: false })
  } catch {
    observer = null
  }
  return {
    stop() {
      observer?.disconnect()
      return durations
    },
  }
}

export function DetectPage() {
  const [file, setFile] = useState<{ blob: File; url: string } | null>(null)
  const [model, setModel] = useState<ModelId>('yolox_s')
  const [backend, setBackend] = useState<BackendPreference>('auto')
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [run, setRun] = useState<Run | null>(null)
  const [shown, setShown] = useState(0)
  const abortRef = useRef<AbortController | null>(null)
  const detectorRef = useRef<Detector | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => () => (file ? URL.revokeObjectURL(file.url) : undefined), [file])
  useEffect(
    () => () => {
      abortRef.current?.abort()
      detectorRef.current?.terminate()
    },
    [],
  )

  const frame = run?.frames[shown]
  useEffect(() => {
    if (videoRef.current && frame) videoRef.current.currentTime = frame.t
  }, [frame])

  function openFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setFile({ blob: f, url: URL.createObjectURL(f) })
    setRun(null)
    setStatus({ kind: 'idle' })
  }

  async function start() {
    if (!file) return
    abortRef.current?.abort()
    const abort = new AbortController()
    abortRef.current = abort
    // A fresh worker per run, so the load time and backend choice are measured each time.
    detectorRef.current?.terminate()
    const detector = createDetector()
    detectorRef.current = detector
    setRun(null)
    setStatus({ kind: 'loading' })
    try {
      const ready = await detector.init({ model, backend })
      setStatus({ kind: 'running', done: 0 })
      let path: 'webcodecs' | 'video' = 'video'
      const frames: FrameDetections[] = []
      const samples: RunSample[] = []
      const longTasks = watchLongTasks()
      const t0 = performance.now()
      for await (const s of sampleFrames(file.blob, {
        signal: abort.signal,
        onPath: (p) => (path = p),
      })) {
        const res = await detector.detect(s.frame, { frameIndex: s.index, t: s.t })
        frames.push(res.result)
        samples.push({ timing: res.timing, detections: res.result.detections.length })
        setStatus({ kind: 'running', done: frames.length })
      }
      const wallMs = performance.now() - t0
      const summary = summariseRun(samples, wallMs, longTasks.stop())
      const clipSeconds = videoRef.current?.duration ?? 0
      setRun({ model, ready, path, frames, summary, clipSeconds })
      setShown(0)
      setStatus({ kind: 'done' })
    } catch (e) {
      if (abort.signal.aborted) return
      setStatus({ kind: 'error', message: e instanceof Error ? e.message : String(e) })
    }
  }

  const busy = status.kind === 'loading' || status.kind === 'running'

  return (
    <main className="mx-auto flex min-h-svh max-w-7xl flex-col gap-4 p-4 text-foreground">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold">Player detection</h1>
          <p className="text-sm text-muted-foreground">
            Open a clip and run the detector on it. The clip stays on this computer.
          </p>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-input px-3 py-1.5 text-sm hover:bg-muted">
          <input
            type="file"
            accept="video/*,.mp4,.mov,.m4v"
            className="sr-only"
            data-testid="detect-file"
            onChange={openFile}
          />
          {file ? 'Open another clip' : 'Open a clip'}
        </label>
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="flex min-w-0 flex-col gap-2">
          <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-border bg-card">
            {file ? (
              <video
                ref={videoRef}
                src={file.url}
                className="absolute inset-0 h-full w-full object-contain"
                playsInline
                muted
                preload="auto"
              />
            ) : (
              <div className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">
                No clip open
              </div>
            )}
            {frame && (
              <svg
                className="pointer-events-none absolute inset-0 h-full w-full"
                viewBox={`0 0 ${frame.width} ${frame.height}`}
                preserveAspectRatio="xMidYMid meet"
                data-testid="detect-overlay"
              >
                {frame.detections.map((d, i) => (
                  <g key={i}>
                    <rect
                      x={d.box.x}
                      y={d.box.y}
                      width={d.box.w}
                      height={d.box.h}
                      fill="none"
                      stroke="var(--info)"
                      strokeWidth={Math.max(1, frame.width / 640)}
                      opacity={0.4 + 0.6 * d.score}
                    />
                    <circle
                      cx={d.foot.x}
                      cy={d.foot.y}
                      r={Math.max(2, frame.width / 320)}
                      fill="var(--gold)"
                    />
                  </g>
                ))}
              </svg>
            )}
          </div>
          {run && run.frames.length > 0 && (
            <label className="flex items-center gap-2 text-sm">
              <span className="shrink-0 text-muted-foreground">Frame</span>
              <input
                type="range"
                className="w-full"
                min={0}
                max={run.frames.length - 1}
                value={shown}
                onChange={(e) => setShown(Number(e.target.value))}
                aria-label="Sampled frame"
              />
              <span className="w-28 shrink-0 font-mono tabular-nums text-muted-foreground">
                {shown + 1}/{run.frames.length} · {frame?.detections.length ?? 0} found
              </span>
            </label>
          )}
        </section>

        <aside className="flex flex-col gap-4">
          <section className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold">Run</h2>
            <div className="flex flex-wrap gap-2">
              <select
                className={SELECT}
                aria-label="Model"
                value={model}
                onChange={(e) => setModel(e.target.value as ModelId)}
                disabled={busy}
              >
                {Object.values(MODELS).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id} ({m.inputWidth}²)
                  </option>
                ))}
              </select>
              <select
                className={SELECT}
                aria-label="Backend"
                value={backend}
                onChange={(e) => setBackend(e.target.value as BackendPreference)}
                disabled={busy}
              >
                <option value="auto">WebGPU if available</option>
                <option value="webgpu">WebGPU only</option>
                <option value="wasm">WASM only</option>
              </select>
              <Button size="sm" onClick={() => void start()} disabled={!file || busy}>
                {busy ? 'Running…' : 'Detect players'}
              </Button>
            </div>
          </section>

          <section className="flex flex-col gap-1 text-sm" data-testid="detect-status">
            {status.kind === 'loading' && (
              <p className="text-muted-foreground">Loading the model…</p>
            )}
            {status.kind === 'running' && (
              <p className="text-muted-foreground">{status.done} frames done</p>
            )}
            {status.kind === 'error' && <p className="text-destructive">{status.message}</p>}
            {run && (
              <>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                  <dt className="text-muted-foreground">Backend</dt>
                  <dd>{run.ready.backend}</dd>
                  <dt className="text-muted-foreground">Decode</dt>
                  <dd>{run.path === 'webcodecs' ? 'WebCodecs' : '<video> seek'}</dd>
                  <dt className="text-muted-foreground">Model load</dt>
                  <dd>
                    {(run.ready.loadMs / 1000).toFixed(1)} s{run.ready.cached ? ' (cached)' : ''}
                  </dd>
                  <dt className="text-muted-foreground">Clip</dt>
                  <dd>
                    {run.summary.frames} frames in {(run.summary.wallMs / 1000).toFixed(1)} s
                  </dd>
                  <dt className="text-muted-foreground">Model run</dt>
                  <dd>
                    {run.summary.inferenceMeanMs.toFixed(0)} ms mean,{' '}
                    {run.summary.inferenceP95Ms.toFixed(0)} ms p95
                  </dd>
                  <dt className="text-muted-foreground">Long tasks</dt>
                  <dd>
                    {run.summary.longTasks} (longest {run.summary.longestTaskMs.toFixed(0)} ms)
                  </dd>
                  <dt className="text-muted-foreground">Players</dt>
                  <dd>{run.summary.detectionsMean.toFixed(1)} per frame</dd>
                </dl>
                <pre
                  className="overflow-x-auto rounded-lg bg-muted p-2 font-mono text-xs"
                  data-testid="perf-row"
                >
                  {perfRow(run.summary, {
                    model: run.model,
                    backend: run.ready.backend,
                    path: run.path,
                    clipSeconds: run.clipSeconds,
                  })}
                </pre>
              </>
            )}
          </section>
        </aside>
      </div>
    </main>
  )
}
