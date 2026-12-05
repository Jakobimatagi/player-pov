/**
 * Numbers for `docs/perf.md` from a detection run on /dev/detect (issue #101). Pure.
 */
import type { DetectTiming } from './protocol'

export interface RunSample {
  timing: DetectTiming
  detections: number
}

export interface RunSummary {
  frames: number
  /** Wall time from the first frame request to the last result, ms. */
  wallMs: number
  /** Mean and 95th percentile of model run time per frame, ms. */
  inferenceMeanMs: number
  inferenceP95Ms: number
  /** Mean of everything the worker did per frame (pre + run + post), ms. */
  workerMeanMs: number
  detectionsMean: number
  longTasks: number
  longestTaskMs: number
}

/** Nearest-rank percentile (`p` in 0–100) of an unsorted list; 0 for an empty one. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length)))
  return sorted[rank - 1]!
}

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

export function summariseRun(
  samples: readonly RunSample[],
  wallMs: number,
  longTaskDurations: readonly number[],
): RunSummary {
  const inference = samples.map((s) => s.timing.inferenceMs)
  return {
    frames: samples.length,
    wallMs,
    inferenceMeanMs: mean(inference),
    inferenceP95Ms: percentile(inference, 95),
    workerMeanMs: mean(
      samples.map((s) => s.timing.preprocessMs + s.timing.inferenceMs + s.timing.postprocessMs),
    ),
    detectionsMean: mean(samples.map((s) => s.detections)),
    longTasks: longTaskDurations.length,
    longestTaskMs: longTaskDurations.reduce((a, b) => Math.max(a, b), 0),
  }
}

/** One Markdown table row: `| backend | path | frames | wall | mean | p95 | long tasks |`. */
export function perfRow(
  s: RunSummary,
  env: { model: string; backend: string; path: string; clipSeconds: number },
): string {
  const f = (n: number) => n.toFixed(0)
  return `| ${env.model} | ${env.backend} | ${env.path} | ${env.clipSeconds.toFixed(1)} s | ${s.frames} | ${(s.wallMs / 1000).toFixed(1)} s | ${f(s.inferenceMeanMs)} ms | ${f(s.inferenceP95Ms)} ms | ${s.longTasks} (max ${f(s.longestTaskMs)} ms) |`
}
