/**
 * The contract for a second look at a play by a model: what goes in (the play's packet) and the
 * few answers that come back. No model is called here; a `PlayReader` does that, and the only one
 * in the app is `fakeReader`, for tests.
 *
 * The model is asked only what the pictures settle better than the tracking: whether the snap
 * frame is right, whether it is a kick, and run or pass. Formation, personnel and player counts
 * stay with the code, which did better at them than the model in a first test.
 */
import { z } from 'zod'
import { packetMeta, PacketMetaSchema, type PlayPacket } from './playPacket'

export const AI_SCHEMA_VERSION = 1

export const AiKickSchema = z.enum(['none', 'kickoff', 'punt', 'field goal', 'unsure'])
export const AiPlayTypeSchema = z.enum(['run', 'pass', 'unsure'])

/** What is sent: the play, its packet (pictures go alongside as blobs) and the schema version. */
export const AiRequestSchema = z.object({
  playId: z.string(),
  schemaVersion: z.literal(AI_SCHEMA_VERSION),
  packet: PacketMetaSchema,
})
export type AiRequestMeta = z.infer<typeof AiRequestSchema>

export interface AiRequest {
  playId: string
  schemaVersion: typeof AI_SCHEMA_VERSION
  packet: PlayPacket
}

export const AiResponseSchema = z.object({
  isSnapFrame: z.boolean(),
  kick: AiKickSchema,
  playType: AiPlayTypeSchema,
  confidence: z.number().min(0).max(1),
  reason: z.string().max(500),
})
export type AiResponse = z.infer<typeof AiResponseSchema>

/** Reads one play. Rejects (or throws) on failure; the caller keeps the code's chart. */
export interface PlayReader {
  read(request: AiRequest, signal: AbortSignal): Promise<AiResponse>
}

/** The request as data, for a manifest or a request body. */
export function requestMeta(r: AiRequest): AiRequestMeta {
  return {
    playId: r.playId,
    schemaVersion: r.schemaVersion,
    packet: packetMeta(r.packet),
  }
}

/** Check a reader's answer before it is used. Throws on a malformed one. */
export function parseAiResponse(value: unknown): AiResponse {
  return AiResponseSchema.parse(value)
}

/**
 * A reader that answers from a table or a function, for tests. It honours the abort signal and
 * can be told to fail or to take a while.
 */
export function fakeReader(
  answer: AiResponse | ((request: AiRequest) => AiResponse),
  opts: { delayMs?: number; fail?: string } = {},
): PlayReader & { calls: AiRequest[] } {
  const calls: AiRequest[] = []
  return {
    calls,
    read(request, signal) {
      calls.push(request)
      return new Promise<AiResponse>((resolve, reject) => {
        const finish = () => {
          if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'))
          if (opts.fail) return reject(new Error(opts.fail))
          resolve(parseAiResponse(typeof answer === 'function' ? answer(request) : answer))
        }
        if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'))
        if (!opts.delayMs) return finish()
        const timer = setTimeout(finish, opts.delayMs)
        signal.addEventListener('abort', () => {
          clearTimeout(timer)
          reject(new DOMException('Aborted', 'AbortError'))
        })
      })
    },
  }
}
