import { webcrypto } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { percentile, perfRow, summariseRun } from '../src/vision/bench'
import { FrameSelector, sampleTimes } from '../src/vision/decode'
import {
  DEFAULT_PARAMS,
  MODELS,
  YOLOX_NANO,
  YOLOX_S,
  modelUrl,
  type ModelHosting,
  type ModelSpec,
} from '../src/vision/detection'
import { createDetectorCore, type DetectorCoreDeps } from '../src/vision/detectorCore'
import { createDetector, type WorkerLike } from '../src/vision/detector'
import { loadModelBytes, sha256Hex, ModelLoadError, verifyModel } from '../src/vision/modelCache'
import {
  clipBox,
  decodeYolox,
  footPoint,
  iou,
  nms,
  toDetections,
  yoloxAnchorCount,
} from '../src/vision/postprocess'
import { letterbox, rgbaToTensor, unletterboxBox } from '../src/vision/preprocess'
import {
  isWorkerRequest,
  isWorkerResponse,
  type WorkerRequest,
  type WorkerResponse,
} from '../src/vision/protocol'
import modelsJson from '../src/vision/models.json'

const subtle = webcrypto.subtle as unknown as SubtleCrypto

/** A tiny YOLOX-shaped spec: 32×32 input, strides 8/16/32 → 16 + 4 + 1 = 21 anchors, 2 classes. */
const TINY: ModelSpec = {
  ...YOLOX_S,
  id: 'tiny',
  inputWidth: 32,
  inputHeight: 32,
  numClasses: 2,
}
const ROW = 5 + TINY.numClasses

/** Raw head output with one person box written at a given anchor. */
function rawOutput(
  spec: ModelSpec,
  boxes: {
    stride: number
    gx: number
    gy: number
    cx: number
    cy: number
    w: number
    h: number
    obj: number
    cls: number
    classIndex?: number
  }[],
): Float32Array {
  const row = 5 + spec.numClasses
  const out = new Float32Array(
    yoloxAnchorCount(spec.inputWidth, spec.inputHeight, spec.strides) * row,
  )
  for (const b of boxes) {
    let base = 0
    for (const s of spec.strides) {
      if (s === b.stride) break
      base += Math.floor(spec.inputWidth / s) * Math.floor(spec.inputHeight / s)
    }
    const gw = Math.floor(spec.inputWidth / b.stride)
    const o = (base + b.gy * gw + b.gx) * row
    out[o] = b.cx / b.stride - b.gx
    out[o + 1] = b.cy / b.stride - b.gy
    out[o + 2] = Math.log(b.w / b.stride)
    out[o + 3] = Math.log(b.h / b.stride)
    out[o + 4] = b.obj
    out[o + 5 + (b.classIndex ?? 0)] = b.cls
  }
  return out
}

describe('model specs', () => {
  it('records source, size and an Apache-2.0 licence for every model', () => {
    for (const m of Object.values(MODELS)) {
      expect(m.hosting.licence).toBe('Apache-2.0')
      expect(m.hosting.url).toMatch(
        /^https:\/\/github\.com\/Megvii-BaseDetection\/YOLOX\/releases\//,
      )
      expect(m.hosting.url.endsWith(`/${m.file}`)).toBe(true)
      expect(m.hosting.bytes).toBeGreaterThan(0)
    }
    expect(Object.keys(modelsJson).sort()).toEqual(
      Object.values(MODELS)
        .map((m) => m.file)
        .sort(),
    )
  })

  it('uses the YOLOX ≥ 0.1.1rc0 input contract', () => {
    expect(YOLOX_S).toMatchObject({ channels: 'bgr', padValue: 114, padAlign: 'top-left' })
    expect(YOLOX_S.mean).toEqual([0, 0, 0])
    expect(YOLOX_S.std).toEqual([1, 1, 1])
    expect(yoloxAnchorCount(640, 640, YOLOX_S.strides)).toBe(8400)
    expect(yoloxAnchorCount(416, 416, YOLOX_NANO.strides)).toBe(3549)
  })

  it('serves models from /models on the site root', () => {
    expect(modelUrl(YOLOX_S)).toBe('/models/yolox_s.onnx')
    expect(modelUrl(YOLOX_NANO, '/app')).toBe('/app/models/yolox_nano.onnx')
  })
})

describe('letterbox', () => {
  it('fits a 16:9 frame at the top-left of a square input', () => {
    const lb = letterbox(1280, 720, 640, 640, 'top-left')
    expect(lb).toMatchObject({ scale: 0.5, offsetX: 0, offsetY: 0, width: 640, height: 360 })
  })

  it('centres when asked', () => {
    const lb = letterbox(1280, 720, 640, 640, 'center')
    expect(lb).toMatchObject({ offsetX: 0, offsetY: 140, height: 360 })
    const tall = letterbox(720, 1280, 640, 640, 'center')
    expect(tall).toMatchObject({ offsetX: 140, offsetY: 0, width: 360 })
  })

  it('upscales small frames and rejects empty ones', () => {
    expect(letterbox(320, 180, 640, 640, 'top-left').scale).toBe(2)
    expect(() => letterbox(0, 10, 640, 640, 'top-left')).toThrow(RangeError)
  })

  it('maps boxes back to source pixels', () => {
    const lb = letterbox(1280, 720, 640, 640, 'center')
    expect(unletterboxBox({ x: 10, y: 150, w: 20, h: 40 }, lb)).toEqual({
      x: 20,
      y: 20,
      w: 40,
      h: 80,
    })
  })
})

describe('rgbaToTensor', () => {
  const spec = {
    inputWidth: 2,
    inputHeight: 1,
    channels: 'bgr' as const,
    mean: [0, 0, 0] as [number, number, number],
    std: [1, 1, 1] as [number, number, number],
  }
  const rgba = [10, 20, 30, 255, 40, 50, 60, 255]

  it('packs planar BGR, ignoring alpha', () => {
    expect(Array.from(rgbaToTensor(rgba, spec))).toEqual([30, 60, 20, 50, 10, 40])
  })

  it('packs RGB with normalisation into a reused buffer', () => {
    const out = new Float32Array(6)
    const got = rgbaToTensor(
      rgba,
      { ...spec, channels: 'rgb', mean: [10, 20, 30], std: [10, 10, 10] },
      out,
    )
    expect(got).toBe(out)
    expect(Array.from(got)).toEqual([0, 3, 0, 3, 0, 3])
  })

  it('rejects the wrong pixel count', () => {
    expect(() => rgbaToTensor([0, 0, 0, 0], spec)).toThrow(RangeError)
  })
})

describe('YOLOX decode', () => {
  it('decodes a person box from grid offsets and log sizes', () => {
    const out = rawOutput(TINY, [
      { stride: 8, gx: 1, gy: 2, cx: 12, cy: 20, w: 6, h: 10, obj: 0.9, cls: 0.8 },
    ])
    const [c, ...rest] = decodeYolox(out, TINY, 0, 0.1)
    expect(rest).toHaveLength(0)
    expect(c!.score).toBeCloseTo(0.72)
    expect(c!.box.x).toBeCloseTo(9)
    expect(c!.box.y).toBeCloseTo(15)
    expect(c!.box.w).toBeCloseTo(6)
    expect(c!.box.h).toBeCloseTo(10)
  })

  it('reads anchors on the coarser strides too', () => {
    const out = rawOutput(TINY, [
      { stride: 32, gx: 0, gy: 0, cx: 16, cy: 16, w: 30, h: 30, obj: 1, cls: 1 },
    ])
    const [c] = decodeYolox(out, TINY, 0, 0.5)
    expect(c!.box.x).toBeCloseTo(1)
    expect(c!.box.w).toBeCloseTo(30)
  })

  it('filters by class and threshold', () => {
    const out = rawOutput(TINY, [
      { stride: 8, gx: 0, gy: 0, cx: 4, cy: 4, w: 4, h: 4, obj: 1, cls: 1, classIndex: 1 },
      { stride: 8, gx: 1, gy: 0, cx: 12, cy: 4, w: 4, h: 4, obj: 0.5, cls: 0.5 },
    ])
    expect(decodeYolox(out, TINY, 0, 0.3)).toHaveLength(0)
    expect(decodeYolox(out, TINY, 0, 0.2)).toHaveLength(1)
    expect(decodeYolox(out, TINY, 1, 0.5)).toHaveLength(1)
  })

  it('rejects an output of the wrong size', () => {
    expect(() => decodeYolox(new Float32Array(ROW), TINY, 0, 0.1)).toThrow(/expected 21/)
  })
})

describe('boxes', () => {
  it('computes IoU', () => {
    const a = { x: 0, y: 0, w: 10, h: 10 }
    expect(iou(a, a)).toBe(1)
    expect(iou(a, { x: 5, y: 0, w: 10, h: 10 })).toBeCloseTo(50 / 150)
    expect(iou(a, { x: 20, y: 0, w: 5, h: 5 })).toBe(0)
    expect(iou({ x: 0, y: 0, w: 0, h: 0 }, { x: 0, y: 0, w: 0, h: 0 })).toBe(0)
  })

  it('suppresses overlaps, keeping the best score, up to a limit', () => {
    const cands = [
      { box: { x: 0, y: 0, w: 10, h: 10 }, score: 0.6 },
      { box: { x: 1, y: 0, w: 10, h: 10 }, score: 0.9 },
      { box: { x: 50, y: 0, w: 10, h: 10 }, score: 0.5 },
      { box: { x: 100, y: 0, w: 10, h: 10 }, score: 0.4 },
    ]
    expect(nms(cands, 0.45).map((c) => c.score)).toEqual([0.9, 0.5, 0.4])
    expect(nms(cands, 0.45, 2).map((c) => c.score)).toEqual([0.9, 0.5])
    expect(nms(cands, 0.95)).toHaveLength(4)
  })

  it('clips to the frame and takes the bottom-centre as the foot', () => {
    expect(clipBox({ x: -5, y: 90, w: 20, h: 20 }, 100, 100)).toEqual({ x: 0, y: 90, w: 15, h: 10 })
    expect(clipBox({ x: 120, y: 0, w: 5, h: 5 }, 100, 100)).toBeNull()
    expect(footPoint({ x: 10, y: 20, w: 6, h: 30 })).toEqual({ x: 13, y: 50 })
  })
})

describe('toDetections', () => {
  it('returns boxes and feet in video pixels, best first', () => {
    // A 64×36 frame letterboxed into 32×32: scale 0.5, top-left.
    const lb = letterbox(64, 36, 32, 32, 'top-left')
    const out = rawOutput(TINY, [
      { stride: 8, gx: 1, gy: 1, cx: 10, cy: 10, w: 4, h: 8, obj: 0.7, cls: 1 },
      { stride: 8, gx: 2, gy: 1, cx: 20, cy: 10, w: 4, h: 8, obj: 0.9, cls: 1 },
      // Overlaps the first: suppressed.
      { stride: 16, gx: 0, gy: 0, cx: 10.2, cy: 10, w: 4, h: 8, obj: 0.5, cls: 1 },
    ])
    const dets = toDetections(out, TINY, lb, 64, 36, { ...DEFAULT_PARAMS, minHeight: 0 })
    expect(dets).toHaveLength(2)
    expect(dets[0]!.score).toBeCloseTo(0.9)
    expect(dets[0]!.box.x).toBeCloseTo(36)
    expect(dets[0]!.box.y).toBeCloseTo(12)
    expect(dets[0]!.box.w).toBeCloseTo(8)
    expect(dets[0]!.box.h).toBeCloseTo(16)
    expect(dets[0]!.foot.x).toBeCloseTo(40)
    expect(dets[0]!.foot.y).toBeCloseTo(28)
  })

  it('drops short boxes and caps the count', () => {
    const lb = letterbox(32, 32, 32, 32, 'top-left')
    const out = rawOutput(TINY, [
      { stride: 8, gx: 0, gy: 0, cx: 4, cy: 4, w: 4, h: 4, obj: 1, cls: 1 },
      { stride: 8, gx: 2, gy: 2, cx: 20, cy: 20, w: 4, h: 8, obj: 0.9, cls: 1 },
      { stride: 8, gx: 3, gy: 0, cx: 28, cy: 4, w: 4, h: 8, obj: 0.8, cls: 1 },
    ])
    const params = { ...DEFAULT_PARAMS, minHeight: 6, maxDetections: 1 }
    const dets = toDetections(out, TINY, lb, 32, 32, params)
    expect(dets).toHaveLength(1)
    expect(dets[0]!.score).toBeCloseTo(0.9)
  })
})

describe('frame sampling', () => {
  it('lists sample times before the end', () => {
    expect(sampleTimes(0.35, 10)).toEqual([0, 0.1, 0.2, 0.3])
    expect(sampleTimes(8, 10)).toHaveLength(80)
    expect(sampleTimes(0, 10)).toEqual([])
    expect(sampleTimes(NaN, 10)).toEqual([])
  })

  it('keeps about 10 of every 30 frames at 29.97 fps', () => {
    const sel = new FrameSelector(10, 1 / 29.97 / 2)
    const kept: number[] = []
    for (let i = 0; i < 240; i++) if (sel.take(i / 29.97)) kept.push(i)
    expect(kept.length).toBeGreaterThanOrEqual(79)
    expect(kept.length).toBeLessThanOrEqual(81)
    expect(kept.slice(0, 4)).toEqual([0, 3, 6, 9])
  })

  it('does not duplicate a frame across a gap', () => {
    const sel = new FrameSelector(10, 0.01)
    expect([0, 0.05, 0.5, 0.55, 0.6].map((t) => sel.take(t))).toEqual([
      true,
      false,
      true,
      false,
      true,
    ])
  })
})

describe('model cache', () => {
  const bytes = new Uint8Array([1, 2, 3, 4, 5])
  const hosting = async (pinned: boolean): Promise<ModelHosting> => ({
    url: 'https://example.test/m.onnx',
    bytes: bytes.length,
    sha256: pinned ? await sha256Hex(bytes, subtle) : null,
    licence: 'Apache-2.0',
  })

  function fakeCaches() {
    const store = new Map<string, Response>()
    const cache = {
      match: async (url: string) => store.get(url)?.clone(),
      put: async (url: string, res: Response) => void store.set(url, res),
      delete: async (url: string) => store.delete(url),
    }
    return { store, caches: { open: async () => cache as unknown as Cache } }
  }

  it('fetches, verifies and caches, then serves from the cache', async () => {
    const { store, caches } = fakeCaches()
    let fetches = 0
    const deps = {
      fetch: async () => (fetches++, new Response(bytes)),
      caches,
      subtle,
    }
    const h = await hosting(true)
    const first = await loadModelBytes('/models/m.onnx', h, deps)
    expect(first.cached).toBe(false)
    expect(store.has('/models/m.onnx')).toBe(true)
    const second = await loadModelBytes('/models/m.onnx', h, deps)
    expect(second.cached).toBe(true)
    expect(Array.from(second.bytes)).toEqual(Array.from(bytes))
    expect(fetches).toBe(1)
  })

  it('drops a bad cached copy and refetches', async () => {
    const { store, caches } = fakeCaches()
    store.set('/m', new Response(new Uint8Array([9, 9, 9, 9, 9])))
    const got = await loadModelBytes('/m', await hosting(true), {
      fetch: async () => new Response(bytes),
      caches,
      subtle,
    })
    expect(got.cached).toBe(false)
  })

  it('works without Cache Storage', async () => {
    const got = await loadModelBytes('/m', await hosting(false), {
      fetch: async () => new Response(bytes),
    })
    expect(got.cached).toBe(false)
  })

  it('explains the SPA fallback, size and hash mismatches, and HTTP errors', async () => {
    const h = await hosting(true)
    const html = new TextEncoder().encode('<!doctype html><html></html>')
    await expect(verifyModel(html, h, subtle)).rejects.toMatchObject({ code: 'not-hosted' })
    await expect(verifyModel(new Uint8Array(3), h, subtle)).rejects.toMatchObject({ code: 'size' })
    await expect(verifyModel(new Uint8Array(5), h, subtle)).rejects.toMatchObject({ code: 'hash' })
    await expect(
      loadModelBytes('/m', h, { fetch: async () => new Response('nope', { status: 404 }) }),
    ).rejects.toBeInstanceOf(ModelLoadError)
  })
})

describe('worker protocol', () => {
  it('recognises requests and responses', () => {
    expect(isWorkerRequest({ type: 'detect', id: 1, frame: {} })).toBe(true)
    expect(isWorkerRequest({ type: 'ready', id: 1 })).toBe(false)
    expect(isWorkerRequest({ type: 'init' })).toBe(false)
    expect(isWorkerRequest(null)).toBe(false)
    expect(isWorkerResponse({ type: 'error', id: 2, message: 'x' })).toBe(true)
    expect(isWorkerResponse({ type: 'init', id: 2 })).toBe(false)
  })
})

interface FakeFrame {
  closed: boolean
}

function coreDeps(output: Float32Array, overrides: Partial<DetectorCoreDeps<FakeFrame>> = {}) {
  const runs: { dims: readonly number[]; length: number }[] = []
  let released = 0
  let clock = 0
  const deps: DetectorCoreDeps<FakeFrame> = {
    loadModel: async () => ({ bytes: new Uint8Array(1), cached: true }),
    createRunner: async (_bytes, pref) => ({
      backend: pref === 'webgpu' ? 'webgpu' : 'wasm',
      run: async (input, dims) => (runs.push({ dims, length: input.length }), output),
      release: async () => void released++,
    }),
    drawLetterboxed: (_f, lb) => new Uint8ClampedArray(lb.inputWidth * lb.inputHeight * 4),
    closeFrame: (f) => void (f.closed = true),
    now: () => (clock += 5),
    ...overrides,
  }
  return { deps, runs, released: () => released }
}

describe('detector core', () => {
  // YOLOX-nano shape so the real spec is exercised: 416² input, 3549 × 85 output.
  const out = new Float32Array(3549 * 85)
  // One person at stride 8, cell (10, 20) of a 1280×720 frame scaled by 0.325.
  const o = (20 * 52 + 10) * 85
  out.set([0.5, 0.5, Math.log(3), Math.log(8), 0.9], o)
  out[o + 5] = 0.9

  it('initialises, detects and closes the frame', async () => {
    const { deps, runs } = coreDeps(out)
    const core = createDetectorCore(deps)
    const ready = await core.handle({
      type: 'init',
      id: 1,
      model: 'yolox_nano',
      modelUrl: '/m',
      backend: 'webgpu',
    })
    expect(ready).toMatchObject({
      type: 'ready',
      id: 1,
      backend: 'webgpu',
      cached: true,
      inputWidth: 416,
    })
    const frame = { closed: false }
    const res = await core.handle({
      type: 'detect',
      id: 2,
      frame,
      width: 1280,
      height: 720,
      frameIndex: 3,
      t: 0.3,
    })
    expect(frame.closed).toBe(true)
    expect(runs).toEqual([{ dims: [1, 3, 416, 416], length: 3 * 416 * 416 }])
    if (res.type !== 'detections') throw new Error(res.type)
    expect(res.result).toMatchObject({ frameIndex: 3, t: 0.3, width: 1280, height: 720 })
    expect(res.result.detections).toHaveLength(1)
    const d = res.result.detections[0]!
    expect(d.score).toBeCloseTo(0.81)
    expect(d.foot.x).toBeCloseTo((10.5 * 8) / 0.325, 3)
    expect(d.foot.y).toBeCloseTo((20.5 * 8 + 32) / 0.325, 3)
    expect(res.timing).toEqual({ preprocessMs: 5, inferenceMs: 5, postprocessMs: 5 })
  })

  it('answers errors with the request id and still closes the frame', async () => {
    const { deps } = coreDeps(out)
    const core = createDetectorCore(deps)
    const frame = { closed: false }
    const res = await core.handle({
      type: 'detect',
      id: 7,
      frame,
      width: 10,
      height: 10,
      frameIndex: 0,
      t: 0,
    })
    expect(res).toEqual({ type: 'error', id: 7, message: 'Detector is not initialised.' })
    expect(frame.closed).toBe(true)
    const bad = createDetectorCore(
      coreDeps(out, { loadModel: async () => Promise.reject(new Error('offline')) }).deps,
    )
    expect(
      await bad.handle({ type: 'init', id: 8, model: 'yolox_s', modelUrl: '/m', backend: 'auto' }),
    ).toEqual({
      type: 'error',
      id: 8,
      message: 'offline',
    })
  })

  it('handles requests in order and releases the session on dispose', async () => {
    const { deps, released } = coreDeps(out)
    const core = createDetectorCore(deps)
    const order: number[] = []
    await Promise.all([
      core
        .handle({ type: 'init', id: 1, model: 'yolox_nano', modelUrl: '/m', backend: 'wasm' })
        .then(() => order.push(1)),
      core
        .handle({
          type: 'detect',
          id: 2,
          frame: { closed: false },
          width: 64,
          height: 36,
          frameIndex: 0,
          t: 0,
        })
        .then((r) => {
          order.push(2)
          expect(r.type).toBe('detections')
        }),
      core.handle({ type: 'dispose', id: 3 }).then((r) => {
        order.push(3)
        expect(r).toEqual({ type: 'disposed', id: 3 })
      }),
    ])
    expect(order).toEqual([1, 2, 3])
    expect(released()).toBe(1)
  })
})

describe('detector client', () => {
  function fakeWorker(reply: (req: WorkerRequest) => WorkerResponse | null) {
    const listeners: ((e: MessageEvent<unknown>) => void)[] = []
    const sent: { req: WorkerRequest; transfer: Transferable[] }[] = []
    let terminated = false
    const worker: WorkerLike = {
      postMessage(req, transfer) {
        sent.push({ req, transfer })
        const res = reply(req)
        if (res)
          queueMicrotask(() => listeners.forEach((l) => l({ data: res } as MessageEvent<unknown>)))
      },
      addEventListener(type: string, fn: (e: never) => void) {
        if (type === 'message') listeners.push(fn as (e: MessageEvent<unknown>) => void)
      },
      terminate: () => void (terminated = true),
    }
    return { worker, sent, terminated: () => terminated }
  }

  it('matches responses to requests and transfers frames', async () => {
    const { worker, sent } = fakeWorker((req) =>
      req.type === 'init'
        ? {
            type: 'ready',
            id: req.id,
            backend: 'wasm',
            loadMs: 1,
            cached: false,
            inputWidth: 640,
            inputHeight: 640,
          }
        : req.type === 'detect'
          ? {
              type: 'detections',
              id: req.id,
              result: {
                frameIndex: req.frameIndex,
                t: req.t,
                width: req.width,
                height: req.height,
                detections: [],
              },
              timing: { preprocessMs: 0, inferenceMs: 0, postprocessMs: 0 },
            }
          : null,
    )
    const det = createDetector(worker)
    const ready = await det.init({ modelUrl: 'https://x.test/models/yolox_s.onnx' })
    expect(ready.backend).toBe('wasm')
    expect(sent[0]!.req).toMatchObject({ type: 'init', model: 'yolox_s', backend: 'auto' })
    const frame = { width: 1280, height: 720, close() {} } as unknown as ImageBitmap
    const res = await det.detect(frame, { frameIndex: 4, t: 0.4 })
    expect(res.result).toMatchObject({ frameIndex: 4, width: 1280, height: 720 })
    expect(sent[1]!.transfer).toEqual([frame])
  })

  it('rejects on worker errors and on terminate', async () => {
    const { worker, terminated } = fakeWorker((req) =>
      req.type === 'init' ? { type: 'error', id: req.id, message: 'no model' } : null,
    )
    const det = createDetector(worker)
    await expect(det.init({ modelUrl: '/m' })).rejects.toThrow('no model')
    const pending = det.detect({ width: 1, height: 1 } as unknown as ImageBitmap, {
      frameIndex: 0,
      t: 0,
    })
    det.terminate()
    await expect(pending).rejects.toThrow('stopped')
    expect(terminated()).toBe(true)
  })
})

describe('bench summary', () => {
  it('summarises a run for docs/perf.md', () => {
    expect(percentile([5, 1, 3, 2, 4], 95)).toBe(5)
    expect(percentile([], 50)).toBe(0)
    const timing = (ms: number) => ({ preprocessMs: 2, inferenceMs: ms, postprocessMs: 1 })
    const s = summariseRun(
      [
        { timing: timing(40), detections: 20 },
        { timing: timing(60), detections: 22 },
      ],
      9000,
      [55, 80],
    )
    expect(s).toEqual({
      frames: 2,
      wallMs: 9000,
      inferenceMeanMs: 50,
      inferenceP95Ms: 60,
      workerMeanMs: 53,
      detectionsMean: 21,
      longTasks: 2,
      longestTaskMs: 80,
    })
    expect(
      perfRow(s, { model: 'yolox_s', backend: 'webgpu', path: 'webcodecs', clipSeconds: 8 }),
    ).toBe('| yolox_s | webgpu | webcodecs | 8.0 s | 2 | 9.0 s | 50 ms | 60 ms | 2 (max 80 ms) |')
  })
})
