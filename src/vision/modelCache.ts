/**
 * Fetch the detector model once and keep it in Cache Storage, so later visits load it offline.
 * Every copy (network or cache) is checked against `models.json` before use: a missing file comes
 * back from the SPA rewrite as `index.html` with status 200, which must not reach ONNX Runtime.
 */
import type { ModelHosting } from './detection'

export const MODEL_CACHE = 'vision-models-v1'

export class ModelLoadError extends Error {
  constructor(
    readonly code: 'http' | 'not-hosted' | 'size' | 'hash',
    message: string,
  ) {
    super(message)
    this.name = 'ModelLoadError'
  }
}

export interface LoadedModel {
  bytes: Uint8Array<ArrayBuffer>
  /** True when it came from Cache Storage rather than the network. */
  cached: boolean
}

export interface ModelLoadDeps {
  fetch: (url: string) => Promise<Response>
  /** Absent where Cache Storage is unavailable (insecure origin, some private modes). */
  caches?: Pick<CacheStorage, 'open'>
  subtle?: Pick<SubtleCrypto, 'digest'>
}

export async function sha256Hex(
  bytes: Uint8Array<ArrayBuffer>,
  subtle: Pick<SubtleCrypto, 'digest'>,
): Promise<string> {
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes))
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Throws a `ModelLoadError` when `bytes` isn't the file `hosting` describes. */
export async function verifyModel(
  bytes: Uint8Array<ArrayBuffer>,
  hosting: ModelHosting,
  subtle?: Pick<SubtleCrypto, 'digest'>,
): Promise<void> {
  if (bytes.byteLength !== hosting.bytes) {
    // The SPA fallback serves index.html for any missing path.
    const head = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart().toLowerCase()
    if (head.startsWith('<!doctype') || head.startsWith('<html')) {
      throw new ModelLoadError(
        'not-hosted',
        'The detector model is not on this server. Run `npm run fetch-model` before building.',
      )
    }
    throw new ModelLoadError(
      'size',
      `Model is ${bytes.byteLength} bytes, expected ${hosting.bytes}.`,
    )
  }
  if (hosting.sha256 && subtle) {
    const got = await sha256Hex(bytes, subtle)
    if (got !== hosting.sha256) {
      throw new ModelLoadError('hash', `Model SHA-256 is ${got}, expected ${hosting.sha256}.`)
    }
  }
}

/**
 * Load the model bytes from Cache Storage, else the network (then cache them). A cached copy that
 * fails verification (say, the pinned model changed) is dropped and fetched again.
 */
export async function loadModelBytes(
  url: string,
  hosting: ModelHosting,
  deps: ModelLoadDeps,
): Promise<LoadedModel> {
  const cache = deps.caches ? await deps.caches.open(MODEL_CACHE).catch(() => null) : null
  if (cache) {
    const hit = await cache.match(url)
    if (hit) {
      const bytes = new Uint8Array(await hit.arrayBuffer())
      try {
        await verifyModel(bytes, hosting, deps.subtle)
        return { bytes, cached: true }
      } catch {
        await cache.delete(url)
      }
    }
  }

  const res = await deps.fetch(url)
  if (!res.ok) throw new ModelLoadError('http', `Model download failed: HTTP ${res.status}.`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  await verifyModel(bytes, hosting, deps.subtle)
  if (cache) {
    // A full cache (quota) is not fatal: the model still loads, just not offline next time.
    await cache
      .put(url, new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } }))
      .catch(() => undefined)
  }
  return { bytes, cached: false }
}
