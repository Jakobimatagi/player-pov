/**
 * Player detection worker (issue #101). Runs YOLOX through ONNX Runtime Web, on WebGPU when the
 * browser has an adapter and on WASM otherwise. ONNX Runtime is imported on the first `init`, so
 * neither the page bundle nor this worker's first chunk carries it.
 *
 * Start it with `createDetector()` from `detector.ts`; the message protocol is in `protocol.ts`.
 */
import type { InferenceSession } from 'onnxruntime-web'
import { createDetectorCore, errorMessage, type InferenceRunner } from './detectorCore'
import { loadModelBytes } from './modelCache'
import type { Letterbox } from './preprocess'
import {
  isWorkerRequest,
  type Backend,
  type BackendPreference,
  type WorkerResponse,
} from './protocol'

type Frame = ImageBitmap | VideoFrame

/** The bits of `DedicatedWorkerGlobalScope` used here (tsconfig's lib is DOM, not WebWorker). */
interface WorkerScope {
  onmessage: ((e: MessageEvent<unknown>) => void) | null
  postMessage(msg: WorkerResponse): void
  crossOriginIsolated?: boolean
}
const scope = self as unknown as WorkerScope

type Ort = typeof import('onnxruntime-web/webgpu')
let ortPromise: Promise<Ort> | null = null
function loadOrt(): Promise<Ort> {
  // The WebGPU build also carries the WASM execution provider, so one import serves both.
  ortPromise ??= import('onnxruntime-web/webgpu').then((ort) => {
    // Threads need SharedArrayBuffer, which needs a cross-origin-isolated page.
    ort.env.wasm.numThreads = scope.crossOriginIsolated
      ? Math.min(4, navigator.hardwareConcurrency || 1)
      : 1
    return ort
  })
  return ortPromise
}

async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  if (!gpu) return false
  try {
    return (await gpu.requestAdapter()) != null
  } catch {
    return false
  }
}

async function createRunner(
  model: Uint8Array<ArrayBuffer>,
  preference: BackendPreference,
): Promise<InferenceRunner> {
  const ort = await loadOrt()
  const open = (backend: Backend) =>
    ort.InferenceSession.create(model, {
      executionProviders: [backend],
      graphOptimizationLevel: 'all',
    })

  let backend: Backend = 'wasm'
  let session: InferenceSession | null = null
  if (preference !== 'wasm' && (preference === 'webgpu' || (await hasWebGpu()))) {
    try {
      session = await open('webgpu')
      backend = 'webgpu'
    } catch (e) {
      if (preference === 'webgpu') throw e
    }
  }
  session ??= await open('wasm')
  const live = session
  const inputName = live.inputNames[0]
  const outputName = live.outputNames[0]
  if (inputName === undefined || outputName === undefined) {
    throw new Error('The model has no input or output.')
  }

  return {
    backend,
    async run(input, dims) {
      const feeds = { [inputName]: new ort.Tensor('float32', input, dims) }
      const results = await live.run(feeds)
      const out = results[outputName]
      if (!out) throw new Error(`The model returned no "${outputName}" output.`)
      const data = (await out.getData()) as ArrayLike<number>
      out.dispose()
      return data
    },
    release: () => live.release(),
  }
}

let canvas: OffscreenCanvas | null = null
let ctx2d: OffscreenCanvasRenderingContext2D | null = null

function drawLetterboxed(frame: Frame, lb: Letterbox, padValue: number) {
  if (!canvas || canvas.width !== lb.inputWidth || canvas.height !== lb.inputHeight) {
    canvas = new OffscreenCanvas(lb.inputWidth, lb.inputHeight)
    ctx2d = canvas.getContext('2d', { willReadFrequently: true })
  }
  if (!ctx2d) throw new Error('This browser has no 2D canvas in workers.')
  // raw colour: the model's letterbox pad value, part of its input contract, not UI.
  ctx2d.fillStyle = `rgb(${padValue}, ${padValue}, ${padValue})`
  ctx2d.fillRect(0, 0, lb.inputWidth, lb.inputHeight)
  ctx2d.drawImage(frame, lb.offsetX, lb.offsetY, lb.width, lb.height)
  return ctx2d.getImageData(0, 0, lb.inputWidth, lb.inputHeight).data
}

const core = createDetectorCore<Frame>({
  loadModel: (url, hosting) =>
    loadModelBytes(url, hosting, {
      fetch: (u) => fetch(u),
      caches: typeof caches === 'undefined' ? undefined : caches,
      subtle: globalThis.crypto?.subtle,
    }),
  createRunner,
  drawLetterboxed,
  closeFrame: (frame) => frame.close(),
  now: () => performance.now(),
})

scope.onmessage = (e) => {
  const req = e.data
  if (!isWorkerRequest(req)) return
  core.handle(req as Parameters<typeof core.handle>[0]).then(
    (res) => scope.postMessage(res),
    (err: unknown) => scope.postMessage({ type: 'error', id: req.id, message: errorMessage(err) }),
  )
}
