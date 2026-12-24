/**
 * A test set for a model's second look: for each play, the packet the model would see and the
 * coach's own answer (run, pass or kick, and whether the snap frame is right). Kept on this
 * computer and downloaded as a zip, one folder per play plus a manifest.json. Nothing is sent.
 *
 * Behind a dev flag that is off by default: `?aitest=1` on the chart page turns it on for this
 * computer, `?aitest=0` turns it off.
 */
import { z } from 'zod'
import { AI_SCHEMA_VERSION } from '../film/aiPass'
import { packetBytes, packetMeta, type PacketImage, type PlayPacket } from '../film/playPacket'
import { zipFiles, type ZipFileEntry } from '../film/zipWriter'

const FLAG_KEY = 'scheme-hq:dev:ai-test-set'

/** Whether the test-set tools show. Off unless turned on with `?aitest=1`. */
export function aiTestSetEnabled(
  search: string,
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): boolean {
  const asked = new URLSearchParams(search).get('aitest')
  try {
    if (asked === '1') storage?.setItem(FLAG_KEY, '1')
    if (asked === '0') storage?.removeItem(FLAG_KEY)
    return storage?.getItem(FLAG_KEY) === '1'
  } catch {
    return asked === '1'
  }
}

export const TrueAnswerSchema = z.object({
  playType: z.enum(['run', 'pass', 'kick']).nullable(),
  /** Whether the snap frame the code picked is right. Null until marked. */
  snapRight: z.boolean().nullable(),
})
export type TrueAnswer = z.infer<typeof TrueAnswerSchema>

const AnswersSchema = z.record(z.string(), TrueAnswerSchema)
const answersKey = (filmId: string) => `scheme-hq:ai-test-answers:${filmId}`

export function loadTrueAnswers(filmId: string): Record<string, TrueAnswer> {
  try {
    const raw = localStorage.getItem(answersKey(filmId))
    if (!raw) return {}
    const v = AnswersSchema.safeParse(JSON.parse(raw))
    return v.success ? v.data : {}
  } catch {
    return {}
  }
}

export function saveTrueAnswers(filmId: string, answers: Record<string, TrueAnswer>): void {
  try {
    localStorage.setItem(answersKey(filmId), JSON.stringify(answers))
  } catch {
    // Private mode or storage full: the answers just aren't kept.
  }
}

export interface TestPlay {
  playId: string
  playNumber: number | null
  answer: TrueAnswer | null
  /** The play's packet, or null when it has none (no known snap). */
  packet: PlayPacket | null
  /** Why there's no packet, when there isn't one. */
  reason?: string
}

/** "play-007" for play 7; the play id when it has no number. Unique within a set. */
export function folderName(
  play: Pick<TestPlay, 'playId' | 'playNumber'>,
  used: Set<string>,
): string {
  const base =
    play.playNumber != null
      ? `play-${String(play.playNumber).padStart(3, '0')}`
      : `play-${play.playId.replace(/[^\w-]+/g, '-').slice(0, 40)}`
  let name = base
  for (let i = 2; used.has(name); i++) name = `${base}-${i}`
  used.add(name)
  return name
}

/** "wide_-1.0s.jpg", "line_+0.0s.jpg". */
export function imageFileName(i: Pick<PacketImage, 'kind' | 'offset'>): string {
  const s = i.offset < 0 ? '-' : '+'
  return `${i.kind}_${s}${Math.abs(i.offset).toFixed(1)}s.jpg`
}

export interface ManifestPlay {
  playId: string
  playNumber: number | null
  folder: string | null
  answer: TrueAnswer | null
  images: string[]
  missing: number[]
  status: string | null
  reason?: string
}

export interface Manifest {
  kind: 'scheme-hq-ai-test-set'
  schemaVersion: typeof AI_SCHEMA_VERSION
  game: string
  createdAt: string
  /** Over the plays with a packet, so the cost of a pass can be judged before one is wired. */
  summary: { packets: number; averageImages: number; averageMB: number; totalMB: number }
  plays: ManifestPlay[]
}

/** The files of the test set, ready to zip. Pure apart from reading the image blobs. */
export async function testSetEntries(
  game: string,
  plays: readonly TestPlay[],
  now = new Date(),
): Promise<{ entries: ZipFileEntry[]; manifest: Manifest }> {
  const enc = new TextEncoder()
  const json = (v: unknown) => enc.encode(JSON.stringify(v, null, 1))
  const used = new Set<string>()
  const entries: ZipFileEntry[] = []
  const manifest: Manifest = {
    kind: 'scheme-hq-ai-test-set',
    schemaVersion: AI_SCHEMA_VERSION,
    game,
    createdAt: now.toISOString(),
    summary: { packets: 0, averageImages: 0, averageMB: 0, totalMB: 0 },
    plays: [],
  }
  let imageCount = 0
  let bytes = 0
  for (const p of plays) {
    if (p.packet == null) {
      manifest.plays.push({
        playId: p.playId,
        playNumber: p.playNumber,
        folder: null,
        answer: p.answer,
        images: [],
        missing: [],
        status: null,
        reason: p.reason ?? 'No known snap, so no packet.',
      })
      continue
    }
    const folder = folderName(p, used)
    const images: string[] = []
    for (const img of p.packet.images) {
      const name = imageFileName(img)
      images.push(name)
      entries.push({
        name: `${folder}/${name}`,
        data: new Uint8Array(await img.blob.arrayBuffer()),
      })
    }
    imageCount += p.packet.images.length
    bytes += packetBytes(p.packet)
    manifest.summary.packets++
    entries.push({ name: `${folder}/packet.json`, data: json(packetMeta(p.packet)) })
    entries.push({ name: `${folder}/answer.json`, data: json(p.answer) })
    manifest.plays.push({
      playId: p.playId,
      playNumber: p.playNumber,
      folder,
      answer: p.answer,
      images,
      missing: p.packet.missing,
      status: p.packet.findings.status,
    })
  }
  const n = manifest.summary.packets
  const mb = (b: number) => Math.round((b / 1_000_000) * 1000) / 1000
  manifest.summary = {
    packets: n,
    averageImages: n ? Math.round((imageCount / n) * 10) / 10 : 0,
    averageMB: n ? mb(bytes / n) : 0,
    totalMB: mb(bytes),
  }
  entries.push({ name: 'manifest.json', data: json(manifest) })
  return { entries, manifest }
}

/** Build the zip and hand it to the browser as a download. */
export async function downloadTestSet(game: string, plays: readonly TestPlay[]): Promise<void> {
  const { entries } = await testSetEntries(game, plays)
  const zip = zipFiles(entries)
  const blob = new Blob([zip as BlobPart], { type: 'application/zip' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${game.replace(/[^\w-]+/g, '-')}-ai-test-set.zip`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
}
