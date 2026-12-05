/**
 * Player detection types and the detector model (issue #101).
 *
 * Everything here is in **video pixel coordinates**: the clip's own resolution (`videoWidth` ×
 * `videoHeight` / `VideoFrame.displayWidth` × `displayHeight`), origin top-left, x right, y down.
 * Mapping to field yards is a later step: project each detection's `foot` through the clip's
 * homography (`project(H, foot)` in `calibrate.ts`). The tracker (#102) consumes `FrameDetections`.
 */
import modelsJson from './models.json'

/** A point in video pixels. Structurally the same as `Point` in `calibrate.ts`. */
export interface PixelPoint {
  x: number
  y: number
}

/** Axis-aligned box in video pixels: top-left corner plus size. */
export interface PixelBox {
  x: number
  y: number
  w: number
  h: number
}

/** One detected person in one frame. */
export interface Detection {
  /** Bounding box, clipped to the frame. */
  box: PixelBox
  /** Detector confidence in [0, 1] (objectness × class probability). */
  score: number
  /**
   * Where the player stands: the bottom-centre of `box`. This is the point that lies on the
   * field plane, so it is the one to project to yards.
   */
  foot: PixelPoint
}

/** All detections for one sampled frame of a clip. */
export interface FrameDetections {
  /** 0-based index among the *sampled* frames (not the clip's native frame number). */
  frameIndex: number
  /** Media time of the frame in seconds from the start of the clip. */
  t: number
  /** Frame size in pixels; the space `box` and `foot` live in. */
  width: number
  height: number
  /** Highest score first, at most `DetectorParams.maxDetections`. */
  detections: Detection[]
}

/** Post-processing knobs. Defaults suit wide all-22 / sideline film with small players. */
export interface DetectorParams {
  /** Drop boxes scoring below this. Low because distant players score low. */
  scoreThreshold: number
  /** Non-maximum suppression IoU: overlapping boxes above this are the same player. */
  iouThreshold: number
  /** Keep at most this many boxes per frame (22 players plus officials and the sideline). */
  maxDetections: number
  /** Drop boxes shorter than this many video pixels (crowd, logos). 0 keeps everything. */
  minHeight: number
}

export const DEFAULT_PARAMS: DetectorParams = {
  scoreThreshold: 0.25,
  iouThreshold: 0.45,
  maxDetections: 64,
  minHeight: 6,
}

/** Where the letterboxed image sits inside the model input. */
export type PadAlign = 'top-left' | 'center'

/**
 * How to feed and read one ONNX detector. Pre/post-processing is driven entirely by this, so a
 * different YOLOX size is a different spec, not different code.
 */
export interface ModelSpec {
  id: string
  /** File under `public/models/`; served as `/models/<file>`. */
  file: string
  /** Fixed input size of the exported graph. */
  inputWidth: number
  inputHeight: number
  /** Channel order the network was trained on. */
  channels: 'rgb' | 'bgr'
  /** Per-channel `(v - mean) / std` on 0–255 values, in `channels` order. */
  mean: [number, number, number]
  std: [number, number, number]
  /** Fill for the letterbox border, 0–255 grey. */
  padValue: number
  padAlign: PadAlign
  /** Output layout. Only YOLOX's raw head output is supported. */
  output: 'yolox'
  /** Feature-map strides of the YOLOX head. */
  strides: number[]
  /** Number of classes in the head (80 for COCO). */
  numClasses: number
  /** Index of "person" among the classes. */
  personClass: number
  /** Where the file comes from and how to check it; see `models.json`. */
  hosting: ModelHosting
}

/**
 * One entry of `models.json`, which `scripts/fetch-model.mjs` reads (and pins `sha256` in).
 * Provenance is recorded in docs/vision-models.md as well.
 */
export interface ModelHosting {
  /** Upstream download the hosted copy was taken from. */
  url: string
  /** Expected size in bytes, a cheap check before hashing. */
  bytes: number
  /** Expected SHA-256 (hex) of the file, or null until pinned. */
  sha256: string | null
  licence: string
}

function hosting(file: keyof typeof modelsJson): ModelHosting {
  return modelsJson[file]
}

/**
 * YOLOX-S, COCO-trained, from the official Megvii release 0.1.1rc0 (Apache-2.0).
 *
 * From 0.1.1rc0 on, YOLOX takes BGR 0–255 with no normalisation, padded with 114 at the
 * top-left (`yolox/data/data_augment.py` `preproc`), and the exported head is not decoded
 * (`decode_in_inference = False`), so the grid decode happens in `decodeYolox`.
 */
export const YOLOX_S: ModelSpec = {
  id: 'yolox_s',
  file: 'yolox_s.onnx',
  inputWidth: 640,
  inputHeight: 640,
  channels: 'bgr',
  mean: [0, 0, 0],
  std: [1, 1, 1],
  padValue: 114,
  padAlign: 'top-left',
  output: 'yolox',
  strides: [8, 16, 32],
  numClasses: 80,
  personClass: 0,
  hosting: hosting('yolox_s.onnx'),
}

/** Smaller, faster, worse on distant players. Same pipeline at 416². */
export const YOLOX_NANO: ModelSpec = {
  ...YOLOX_S,
  id: 'yolox_nano',
  file: 'yolox_nano.onnx',
  inputWidth: 416,
  inputHeight: 416,
  hosting: hosting('yolox_nano.onnx'),
}

export const MODELS = { yolox_s: YOLOX_S, yolox_nano: YOLOX_NANO } as const
export type ModelId = keyof typeof MODELS

export const DEFAULT_MODEL: ModelId = 'yolox_s'

/** URL the app serves a model from (Vite copies `public/` to the site root). */
export function modelUrl(spec: ModelSpec, base = '/'): string {
  return `${base.endsWith('/') ? base : `${base}/`}models/${spec.file}`
}
