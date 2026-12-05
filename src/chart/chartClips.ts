/**
 * The chart page's clip list: breakdown fields per play, the filters over them, which local
 * file plays each angle, and frame stepping. Pure, so it is tested without a browser.
 */
import type { FilmSide } from '../data/database.types'
import type { ExportFile } from '../film/exportFiles'
import type { ReadPlay } from '../film/hudlImport'

export interface ChartClipFile {
  angle: string
  /** Path inside the export when it was imported, e.g. "Game/Wide - Clip 007.mp4". */
  fileName: string
  size: number
}

export interface ChartClip {
  id: string
  playNumber: number | null
  side: FilmSide | null
  quarter: number | null
  down: number | null
  distance: number | null
  hash: 'L' | 'M' | 'R' | null
  yardLine: number | null
  personnel: string | null
  formation: string | null
  result: string | null
  gainLoss: number | null
  startMs: number
  endMs: number
  /** Time of the snap inside the clip, or null until the coach sets it. */
  snapMs: number | null
  /** The play charted from this clip. */
  playId: string | null
  files: ChartClipFile[]
}

export interface ClipFilter {
  side: FilmSide | 'all'
  down: number | 'all'
  formation: string | 'all'
}

export const NO_FILTER: ClipFilter = { side: 'all', down: 'all', formation: 'all' }

export function filterClips(clips: readonly ChartClip[], filter: ClipFilter): ChartClip[] {
  return clips.filter(
    (clip) =>
      (filter.side === 'all' || clip.side === filter.side) &&
      (filter.down === 'all' || clip.down === filter.down) &&
      (filter.formation === 'all' || clip.formation === filter.formation),
  )
}

const SIDE_ORDER: readonly FilmSide[] = ['offense', 'defense', 'kick', 'special']

/** The values each filter can take, from the clips themselves. */
export function filterOptions(clips: readonly ChartClip[]): {
  sides: FilmSide[]
  downs: number[]
  formations: string[]
} {
  const sides = new Set<FilmSide>()
  const downs = new Set<number>()
  const formations = new Set<string>()
  for (const clip of clips) {
    if (clip.side) sides.add(clip.side)
    if (clip.down != null) downs.add(clip.down)
    if (clip.formation) formations.add(clip.formation)
  }
  return {
    sides: SIDE_ORDER.filter((s) => sides.has(s)),
    downs: [...downs].sort((a, b) => a - b),
    formations: [...formations].sort((a, b) => a.localeCompare(b)),
  }
}

export const SIDE_LABEL: Record<FilmSide, string> = {
  offense: 'Offense',
  defense: 'Defense',
  kick: 'Kicking',
  special: 'Special teams',
}

const ORDINAL = ['', '1st', '2nd', '3rd', '4th']

/** "2nd & 7 · -25 · Q1". Empty when the clip has no breakdown fields. */
export function situation(clip: ChartClip): string {
  return [
    clip.down ? `${ORDINAL[clip.down]} & ${clip.distance ?? '?'}` : null,
    clip.yardLine != null
      ? clip.yardLine > 0
        ? `+${clip.yardLine}`
        : String(clip.yardLine)
      : null,
    clip.quarter ? `Q${clip.quarter}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Default name for a play charted from a clip: "Play 12 · Trips Rt". */
export function playName(clip: ChartClip): string {
  const number = clip.playNumber != null ? `Play ${clip.playNumber}` : 'Charted play'
  return clip.formation ? `${number} · ${clip.formation}`.slice(0, 80) : number
}

const angleRank = (angle: string) => {
  const a = angle.toLowerCase().replace(/[^a-z]/g, '')
  if (a === 'wide' || a === 'sideline') return 0
  if (a === 'endzone' || a === 'ez') return 1
  return 2
}

/** Wide first, then End Zone, then any other angle A to Z. */
export function orderAngles(angles: readonly string[]): string[] {
  return [...new Set(angles)].sort(
    (a, b) => angleRank(a) - angleRank(b) || a.localeCompare(b, undefined, { numeric: true }),
  )
}

const baseName = (path: string) => (path.split(/[\\/]/).pop() ?? '').toLowerCase()
const fileKey = (name: string, size: number) => `${baseName(name)}:${size}`

/**
 * Which file of a re-opened export plays each clip angle, keyed `<clip id>:<angle>`. Files
 * match on name (without the folder, which differs between the zip and its unzipped folder)
 * and size; the import already checked the fingerprints of the same files.
 */
export function matchExportFiles(
  clips: readonly ChartClip[],
  files: readonly ExportFile[],
): Map<string, ExportFile> {
  const byKey = new Map<string, ExportFile>()
  for (const file of files) {
    const key = fileKey(file.name, file.size)
    if (!byKey.has(key)) byKey.set(key, file)
  }
  const out = new Map<string, ExportFile>()
  for (const clip of clips) {
    for (const f of clip.files) {
      const hit = byKey.get(fileKey(f.fileName, f.size))
      if (hit) out.set(clipFileKey(clip.id, f.angle), hit)
    }
  }
  return out
}

export const clipFileKey = (clipId: string, angle: string) => `${clipId}:${angle}`

/** Hudl exports are 30 frames a second, or 29.97 which steps the same at this precision. */
export const FRAME_SECONDS = 1 / 30

/** One frame back (-1) or forward (1), kept inside the clip. */
export function stepFrame(time: number, dir: -1 | 1, duration: number): number {
  const next = Math.round((time + dir * FRAME_SECONDS) * 1000) / 1000
  const end = Number.isFinite(duration) && duration > 0 ? duration : Infinity
  return Math.min(Math.max(0, next), end)
}

/** The snap as a clip time in ms, inside the clip's range. */
export function snapFromTime(clip: Pick<ChartClip, 'startMs' | 'endMs'>, seconds: number): number {
  return Math.min(clip.endMs, Math.max(clip.startMs, Math.round(seconds * 1000)))
}

/** "0:04.27" for a time in seconds. */
export function formatClipTime(seconds: number): string {
  const s = Math.max(0, seconds)
  const minutes = Math.floor(s / 60)
  const rest = s - minutes * 60
  return `${minutes}:${rest.toFixed(2).padStart(5, '0')}`
}

/**
 * A clip from an export read on this computer, for example mode where nothing is saved.
 * Its id is the play number.
 */
export function clipFromRead(play: ReadPlay): ChartClip {
  const t = play.tags
  const lengths = play.files.map((f) => f.durationMs ?? 0)
  return {
    id: `play-${play.playNumber}`,
    playNumber: play.playNumber,
    side: t?.side ?? null,
    quarter: t?.quarter ?? null,
    down: t?.down ?? null,
    distance: t?.distance ?? null,
    hash: t?.hash ?? null,
    yardLine: t?.yard_line ?? null,
    personnel: t?.personnel ?? null,
    formation: t?.formation ?? null,
    result: t?.result ?? null,
    gainLoss: t?.gain_loss ?? null,
    startMs: 0,
    endMs: Math.max(1, ...lengths),
    snapMs: null,
    playId: null,
    files: play.files.map((f) => ({ angle: f.angle, fileName: f.fileName, size: f.size })),
  }
}
