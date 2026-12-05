/**
 * Page-side handle on the detection worker: promise per request, frames transferred (not copied).
 *
 *   const detector = createDetector()
 *   const ready = await detector.init({ backend: 'auto' })
 *   const { result } = await detector.detect(frame, { frameIndex, t })   // frame is closed for you
 *   detector.terminate()
 */
import { DEFAULT_MODEL, MODELS, modelUrl, type DetectorParams, type ModelId } from './detection'
import {
  isWorkerResponse,
  type BackendPreference,
  type DetectionsResponse,
  type ReadyResponse,
  type WorkerRequest,
  type WorkerResponse,
} from './protocol'

type Frame = ImageBitmap | VideoFrame

/** Minimal worker surface, so the client can be tested with a fake. */
export interface WorkerLike {
  postMessage(msg: WorkerRequest, transfer: Transferable[]): void
  addEventListener(type: 'message', fn: (e: MessageEvent<unknown>) => void): void
  addEventListener(type: 'error', fn: (e: ErrorEvent) => void): void
  terminate(): void
}

export interface InitOptions {
  model?: ModelId
  backend?: BackendPreference
  params?: Partial<DetectorParams>
  /** Override the model URL (defaults to `/models/<file>` on this origin). */
  modelUrl?: string
}

export interface Detector {
  init(opts?: InitOptions): Promise<ReadyResponse>
  /** Detect people in `frame`. Ownership of `frame` passes to the worker, which closes it. */
  detect(frame: Frame, at: { frameIndex: number; t: number }): Promise<DetectionsResponse>
  terminate(): void
}

export class DetectorError extends Error {
  override name = 'DetectorError'
}

function frameSize(frame: Frame): { width: number; height: number } {
  return 'displayWidth' in frame
    ? { width: frame.displayWidth, height: frame.displayHeight }
    : { width: frame.width, height: frame.height }
}

export function spawnDetectorWorker(): WorkerLike {
  return new Worker(new URL('./detect.worker.ts', import.meta.url), {
    type: 'module',
    name: 'detect',
  })
}

export function createDetector(worker: WorkerLike = spawnDetectorWorker()): Detector {
  let nextId = 1
  const pending = new Map<
    number,
    { resolve: (r: WorkerResponse) => void; reject: (e: Error) => void }
  >()

  const failAll = (err: Error) => {
    for (const p of pending.values()) p.reject(err)
    pending.clear()
  }

  worker.addEventListener('message', (e) => {
    const res = e.data
    if (!isWorkerResponse(res)) return
    const p = pending.get(res.id)
    if (!p) return
    pending.delete(res.id)
    if (res.type === 'error') p.reject(new DetectorError(res.message))
    else p.resolve(res)
  })
  worker.addEventListener('error', (e) => {
    failAll(new DetectorError(e.message || 'The detection worker failed to start.'))
  })

  function send<T extends WorkerResponse>(
    req: WorkerRequest,
    transfer: Transferable[],
    expect: T['type'],
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      pending.set(req.id, {
        resolve: (r) =>
          r.type === expect
            ? resolve(r as T)
            : reject(new DetectorError(`Expected ${expect}, got ${r.type}.`)),
        reject,
      })
      try {
        worker.postMessage(req, transfer)
      } catch (e) {
        pending.delete(req.id)
        reject(e instanceof Error ? e : new DetectorError(String(e)))
      }
    })
  }

  return {
    init(opts = {}) {
      const model = opts.model ?? DEFAULT_MODEL
      const url = opts.modelUrl ?? new URL(modelUrl(MODELS[model]), location.href).href
      return send<ReadyResponse>(
        {
          type: 'init',
          id: nextId++,
          model,
          modelUrl: url,
          backend: opts.backend ?? 'auto',
          params: opts.params,
        },
        [],
        'ready',
      )
    },
    detect(frame, at) {
      const { width, height } = frameSize(frame)
      return send<DetectionsResponse>(
        { type: 'detect', id: nextId++, frame, width, height, ...at },
        [frame],
        'detections',
      )
    },
    terminate() {
      worker.terminate()
      failAll(new DetectorError('The detector was stopped.'))
    },
  }
}
