/**
 * Messages between the page and `detect.worker.ts`. Every request carries an `id`; the worker
 * answers each with exactly one response with the same `id` (a result or an `error`).
 *
 * `F` is the frame type: `ImageBitmap | VideoFrame` in the browser (both are transferable, and the
 * worker closes them), anything in tests.
 */
import type { DetectorParams, FrameDetections, ModelId } from './detection'

/** What to try first. `auto` uses WebGPU when the browser has an adapter, else WASM. */
export type BackendPreference = 'auto' | 'webgpu' | 'wasm'
/** What actually runs the model. */
export type Backend = 'webgpu' | 'wasm'

export interface InitRequest {
  type: 'init'
  id: number
  model: ModelId
  /** Absolute URL of the model file (the worker's own base may differ from the page's). */
  modelUrl: string
  backend: BackendPreference
  params?: Partial<DetectorParams>
}

export interface DetectRequest<F> {
  type: 'detect'
  id: number
  frame: F
  /** Frame size in pixels: the space detections are returned in. */
  width: number
  height: number
  frameIndex: number
  /** Media time in seconds. */
  t: number
}

export interface DisposeRequest {
  type: 'dispose'
  id: number
}

export type WorkerRequest<F = ImageBitmap | VideoFrame> =
  InitRequest | DetectRequest<F> | DisposeRequest

export interface ReadyResponse {
  type: 'ready'
  id: number
  backend: Backend
  /** Model fetch (or cache read) plus session creation, in ms. */
  loadMs: number
  cached: boolean
  inputWidth: number
  inputHeight: number
}

export interface DetectTiming {
  /** Letterbox draw + pixel read + tensor pack. */
  preprocessMs: number
  inferenceMs: number
  postprocessMs: number
}

export interface DetectionsResponse {
  type: 'detections'
  id: number
  result: FrameDetections
  timing: DetectTiming
}

export interface DisposedResponse {
  type: 'disposed'
  id: number
}

export interface ErrorResponse {
  type: 'error'
  id: number
  message: string
}

export type WorkerResponse = ReadyResponse | DetectionsResponse | DisposedResponse | ErrorResponse

const REQUEST_TYPES = new Set(['init', 'detect', 'dispose'])
const RESPONSE_TYPES = new Set(['ready', 'detections', 'disposed', 'error'])

function hasTypeAndId(v: unknown): v is { type: string; id: number } {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as { type?: unknown }).type === 'string' &&
    typeof (v as { id?: unknown }).id === 'number'
  )
}

/** Shape check for messages arriving at the worker. */
export function isWorkerRequest(v: unknown): v is WorkerRequest<unknown> {
  return hasTypeAndId(v) && REQUEST_TYPES.has(v.type)
}

/** Shape check for messages arriving at the page. */
export function isWorkerResponse(v: unknown): v is WorkerResponse {
  return hasTypeAndId(v) && RESPONSE_TYPES.has(v.type)
}
