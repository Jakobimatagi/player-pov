import type { CompiledPlay, Team } from '../play/types'

/** One player on the 2D fallback: where the player lines up, then the path they run. */
export interface FlatPlayer {
  id: string
  team: Team
  points: { x: number; y: number }[]
}

export interface FlatPlay {
  name: string
  players: FlatPlayer[]
  /** Someone moves. A play drawn with no routes yet has players but nothing to run. */
  hasRoutes: boolean
}

/** The open play as top-down points for the 2D fallback. Field yards, as the play stores them. */
export function flatPlay(play: CompiledPlay): FlatPlay {
  const players: FlatPlayer[] = []
  let hasRoutes = false
  for (let i = 0; i < play.count; i += 1) {
    const start = play.wpStart[i] ?? 0
    const end = play.wpStart[i + 1] ?? start
    const points: { x: number; y: number }[] = []
    for (let k = start; k < end; k += 1) {
      points.push({ x: play.wpX[k] ?? 0, y: play.wpY[k] ?? 0 })
    }
    if (points.length === 0) continue
    const first = points[0]
    if (first != null && points.some((p) => Math.hypot(p.x - first.x, p.y - first.y) > 0.25)) {
      hasRoutes = true
    }
    players.push({ id: play.ids[i] ?? `p${i}`, team: play.teams[i] ?? 'offense', points })
  }
  return { name: play.meta.name, players, hasRoutes }
}

/**
 * What to try when 3D won't start, for the browser and system the visitor is on. Names an
 * operating system only when the user agent says which one it is.
 */
export function webglTips(userAgent: string): string[] {
  const ua = userAgent
  const mobile = /Android|iPhone|iPad|iPod/.test(ua)
  const tips: string[] = []
  if (!mobile) {
    if (/Edg\//.test(ua)) tips.push('Turn on hardware acceleration in edge://settings/system')
    else if (/Firefox\//.test(ua))
      tips.push('Turn on hardware acceleration in Firefox settings, under Performance')
    else if (/Chrome\//.test(ua) || /CrOS/.test(ua))
      tips.push('Turn on hardware acceleration in chrome://settings/system')
    else tips.push('Turn on hardware acceleration in your browser’s settings')
  }
  if (/CrOS/.test(ua)) tips.push('Update ChromeOS')
  else if (/Windows/.test(ua)) tips.push('Update Windows and your graphics driver')
  else if (/iPhone|iPad|iPod/.test(ua)) tips.push('Update iOS and Safari')
  else if (/Android/.test(ua)) tips.push('Update Android and your browser')
  else if (/Macintosh|Mac OS X/.test(ua)) tips.push('Update macOS and your browser')
  else if (/Linux/.test(ua)) tips.push('Update your browser and graphics driver')
  else tips.push('Update your browser and your device’s software')
  return tips
}
