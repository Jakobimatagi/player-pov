/**
 * Detector input: letterbox a frame into the model's fixed input and pack it as a tensor.
 * Pure (no DOM, no ONNX) so it is unit tested; the worker only does the `drawImage`.
 */
import type { ModelSpec, PadAlign, PixelBox } from './detection'

/** How a source frame maps into the model input: `input = source * scale + offset`. */
export interface Letterbox {
  scale: number
  /** Where the scaled frame starts inside the input, in input pixels. */
  offsetX: number
  offsetY: number
  /** Size of the scaled frame inside the input. */
  width: number
  height: number
  /** Input size. */
  inputWidth: number
  inputHeight: number
}

/**
 * Fit `srcW × srcH` inside `dstW × dstH` without distortion. The scaled size is rounded to whole
 * pixels (as `cv2.resize` and `drawImage` do), and `scale` is the exact ratio used for mapping
 * back. Upscales small frames too, which YOLOX's `preproc` also does.
 */
export function letterbox(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  align: PadAlign,
): Letterbox {
  if (!(srcW > 0 && srcH > 0 && dstW > 0 && dstH > 0)) {
    throw new RangeError(`Bad letterbox size ${srcW}×${srcH} → ${dstW}×${dstH}`)
  }
  const scale = Math.min(dstW / srcW, dstH / srcH)
  const width = Math.min(dstW, Math.round(srcW * scale))
  const height = Math.min(dstH, Math.round(srcH * scale))
  const offsetX = align === 'center' ? Math.floor((dstW - width) / 2) : 0
  const offsetY = align === 'center' ? Math.floor((dstH - height) / 2) : 0
  return { scale, offsetX, offsetY, width, height, inputWidth: dstW, inputHeight: dstH }
}

/** Map a box from model-input pixels back to source-frame pixels. */
export function unletterboxBox(box: PixelBox, lb: Letterbox): PixelBox {
  return {
    x: (box.x - lb.offsetX) / lb.scale,
    y: (box.y - lb.offsetY) / lb.scale,
    w: box.w / lb.scale,
    h: box.h / lb.scale,
  }
}

/**
 * Pack an RGBA image (as from `getImageData`) of exactly the model input size into a planar
 * NCHW Float32 tensor in the spec's channel order and normalisation. Alpha is ignored.
 */
export function rgbaToTensor(
  rgba: ArrayLike<number>,
  spec: Pick<ModelSpec, 'inputWidth' | 'inputHeight' | 'channels' | 'mean' | 'std'>,
  out?: Float32Array,
): Float32Array {
  const plane = spec.inputWidth * spec.inputHeight
  if (rgba.length !== plane * 4) {
    throw new RangeError(`Expected ${plane * 4} RGBA bytes, got ${rgba.length}`)
  }
  const tensor = out ?? new Float32Array(plane * 3)
  if (tensor.length !== plane * 3) throw new RangeError('Output tensor has the wrong size')
  // Source RGBA offset for each output plane.
  const order = spec.channels === 'bgr' ? [2, 1, 0] : [0, 1, 2]
  for (let c = 0; c < 3; c++) {
    const src = order[c]!
    const mean = spec.mean[c]!
    const inv = 1 / spec.std[c]!
    const base = c * plane
    for (let i = 0; i < plane; i++) {
      tensor[base + i] = (rgba[i * 4 + src]! - mean) * inv
    }
  }
  return tensor
}
