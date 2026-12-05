/**
 * Detector output → `Detection[]`: decode the YOLOX head, keep people, run NMS, map back to video
 * pixels and take the foot point. Pure, so it is tested without the model.
 */
import type { Detection, DetectorParams, ModelSpec, PixelBox, PixelPoint } from './detection'
import { unletterboxBox, type Letterbox } from './preprocess'

/** A candidate box in model-input pixels. */
export interface Candidate {
  box: PixelBox
  score: number
}

/** Rows per YOLOX output for an input size: one per grid cell over all strides. */
export function yoloxAnchorCount(inputWidth: number, inputHeight: number, strides: number[]) {
  return strides.reduce((n, s) => n + Math.floor(inputWidth / s) * Math.floor(inputHeight / s), 0)
}

/**
 * Decode YOLOX's raw head output `[1, anchors, 5 + numClasses]` (`decode_in_inference = False`),
 * keeping only `classIndex` boxes scoring at least `threshold`. Mirrors `demo_postprocess` in
 * YOLOX's ONNX demo: centre = (offset + grid cell) · stride, size = exp(log size) · stride.
 * Objectness and class scores are already sigmoided by the exported head.
 */
export function decodeYolox(
  output: ArrayLike<number>,
  spec: Pick<ModelSpec, 'inputWidth' | 'inputHeight' | 'strides' | 'numClasses'>,
  classIndex: number,
  threshold: number,
): Candidate[] {
  const stride = 5 + spec.numClasses
  const anchors = yoloxAnchorCount(spec.inputWidth, spec.inputHeight, spec.strides)
  if (output.length !== anchors * stride) {
    throw new RangeError(
      `YOLOX output has ${output.length} values, expected ${anchors} × ${stride} = ${anchors * stride}`,
    )
  }
  const out: Candidate[] = []
  let row = 0
  for (const s of spec.strides) {
    const gw = Math.floor(spec.inputWidth / s)
    const gh = Math.floor(spec.inputHeight / s)
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++, row++) {
        const o = row * stride
        const score = output[o + 4]! * output[o + 5 + classIndex]!
        if (score < threshold) continue
        const cx = (output[o]! + gx) * s
        const cy = (output[o + 1]! + gy) * s
        const w = Math.exp(output[o + 2]!) * s
        const h = Math.exp(output[o + 3]!) * s
        out.push({ box: { x: cx - w / 2, y: cy - h / 2, w, h }, score })
      }
    }
  }
  return out
}

export function iou(a: PixelBox, b: PixelBox): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const inter = ix * iy
  const union = a.w * a.h + b.w * b.h - inter
  return union > 0 ? inter / union : 0
}

/**
 * Greedy non-maximum suppression: highest score first, drop anything overlapping a kept box by
 * more than `iouThreshold`. Returns at most `limit` candidates, highest score first.
 */
export function nms<T extends Candidate>(
  cands: readonly T[],
  iouThreshold: number,
  limit = Infinity,
) {
  const sorted = [...cands].sort((a, b) => b.score - a.score)
  const kept: T[] = []
  for (const c of sorted) {
    if (kept.length >= limit) break
    if (kept.every((k) => iou(k.box, c.box) <= iouThreshold)) kept.push(c)
  }
  return kept
}

/** Clip a box to `[0, width] × [0, height]`; null when nothing is left. */
export function clipBox(box: PixelBox, width: number, height: number): PixelBox | null {
  const x0 = Math.max(0, box.x)
  const y0 = Math.max(0, box.y)
  const x1 = Math.min(width, box.x + box.w)
  const y1 = Math.min(height, box.y + box.h)
  if (x1 <= x0 || y1 <= y0) return null
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** Bottom-centre of a box: where a standing player touches the field. */
export function footPoint(box: PixelBox): PixelPoint {
  return { x: box.x + box.w / 2, y: box.y + box.h }
}

/**
 * The whole post-process for one frame: decode, NMS in input space, map to video pixels, clip,
 * drop tiny boxes, attach foot points.
 */
export function toDetections(
  output: ArrayLike<number>,
  spec: ModelSpec,
  lb: Letterbox,
  frameWidth: number,
  frameHeight: number,
  params: DetectorParams,
): Detection[] {
  const cands = decodeYolox(output, spec, spec.personClass, params.scoreThreshold)
  const dets: Detection[] = []
  for (const c of nms(cands, params.iouThreshold)) {
    if (dets.length >= params.maxDetections) break
    const box = clipBox(unletterboxBox(c.box, lb), frameWidth, frameHeight)
    if (!box || box.h < params.minHeight) continue
    dets.push({ box, score: c.score, foot: footPoint(box) })
  }
  return dets
}
