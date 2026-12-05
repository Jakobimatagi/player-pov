/**
 * The detector worker's logic, with ONNX Runtime, the canvas and the network injected. The worker
 * file wires in the real ones; tests wire in fakes. Requests are handled one at a time, in order.
 */
import {
  DEFAULT_PARAMS,
  MODELS,
  type DetectorParams,
  type ModelHosting,
  type ModelSpec,
} from './detection'
import type { LoadedModel } from './modelCache'
import { toDetections } from './postprocess'
import { letterbox, rgbaToTensor, type Letterbox } from './preprocess'
import type { Backend, BackendPreference, WorkerRequest, WorkerResponse } from './protocol'

/** A loaded model, ready to run. */
export interface InferenceRunner {
  backend: Backend
  /** Run on one NCHW float tensor; returns the first output's data. */
  run(input: Float32Array, dims: readonly number[]): Promise<ArrayLike<number>>
  release(): Promise<void>
}

export interface DetectorCoreDeps<F> {
  loadModel(url: string, hosting: ModelHosting): Promise<LoadedModel>
  createRunner(model: Uint8Array<ArrayBuffer>, backend: BackendPreference): Promise<InferenceRunner>
  /**
   * Draw `frame` into an `lb.inputWidth × lb.inputHeight` image filled with `padValue` grey, the
   * frame scaled into `lb`'s rectangle, and return its RGBA pixels.
   */
  drawLetterboxed(frame: F, lb: Letterbox, padValue: number): ArrayLike<number>
  /** Release the frame's memory (`ImageBitmap.close` / `VideoFrame.close`). */
  closeFrame(frame: F): void
  now(): number
}

export interface DetectorCore<F> {
  handle(req: WorkerRequest<F>): Promise<WorkerResponse>
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export function createDetectorCore<F>(deps: DetectorCoreDeps<F>): DetectorCore<F> {
  let runner: InferenceRunner | null = null
  let spec: ModelSpec | null = null
  let params: DetectorParams = DEFAULT_PARAMS
  let tensor: Float32Array | null = null
  let queue: Promise<unknown> = Promise.resolve()

  async function process(req: WorkerRequest<F>): Promise<WorkerResponse> {
    switch (req.type) {
      case 'init': {
        const start = deps.now()
        const next = MODELS[req.model]
        if (!next) throw new Error(`Unknown model ${String(req.model)}.`)
        const model = await deps.loadModel(req.modelUrl, next.hosting)
        const created = await deps.createRunner(model.bytes, req.backend)
        if (runner) await runner.release()
        runner = created
        spec = next
        params = { ...DEFAULT_PARAMS, ...req.params }
        tensor = new Float32Array(3 * next.inputWidth * next.inputHeight)
        return {
          type: 'ready',
          id: req.id,
          backend: created.backend,
          loadMs: deps.now() - start,
          cached: model.cached,
          inputWidth: next.inputWidth,
          inputHeight: next.inputHeight,
        }
      }
      case 'detect': {
        try {
          if (!runner || !spec || !tensor) throw new Error('Detector is not initialised.')
          const t0 = deps.now()
          const lb = letterbox(
            req.width,
            req.height,
            spec.inputWidth,
            spec.inputHeight,
            spec.padAlign,
          )
          const rgba = deps.drawLetterboxed(req.frame, lb, spec.padValue)
          rgbaToTensor(rgba, spec, tensor)
          const t1 = deps.now()
          const output = await runner.run(tensor, [1, 3, spec.inputHeight, spec.inputWidth])
          const t2 = deps.now()
          const detections = toDetections(output, spec, lb, req.width, req.height, params)
          const t3 = deps.now()
          return {
            type: 'detections',
            id: req.id,
            result: {
              frameIndex: req.frameIndex,
              t: req.t,
              width: req.width,
              height: req.height,
              detections,
            },
            timing: { preprocessMs: t1 - t0, inferenceMs: t2 - t1, postprocessMs: t3 - t2 },
          }
        } finally {
          deps.closeFrame(req.frame)
        }
      }
      case 'dispose': {
        if (runner) await runner.release()
        runner = null
        spec = null
        tensor = null
        return { type: 'disposed', id: req.id }
      }
    }
  }

  return {
    handle(req) {
      const result = queue.then(() =>
        process(req).catch((e: unknown): WorkerResponse => ({
          type: 'error',
          id: req.id,
          message: errorMessage(e),
        })),
      )
      queue = result
      return result
    },
  }
}
