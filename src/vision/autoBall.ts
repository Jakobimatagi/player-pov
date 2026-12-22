/**
 * Find the ball at the snap with no tap: the line of scrimmage, the ball's spot across the
 * field and which way the offense is going, from where the players stand (field yards).
 *
 * - The line of scrimmage is the thinnest band across the field holding the most players: the
 *   two lines face each other there, ten or so players within a yard and a bit of it.
 * - The ball is the middle of that crowd side to side.
 * - The defense is the side with players far off the ball (safeties, ten yards and more); the
 *   offense's deepest player is rarely past eight. With team colours each colour holds one side
 *   of the line, so the colour with the deep players is the defense.
 */

import type { Point } from './calibrate'
import type { SnapSpot } from './seed'

export interface SnapPlayer {
  at: Point
  /** 0 or 1 from jersey colour, when known. */
  team?: number
}

export interface FoundSnap {
  spot: SnapSpot
  /** Which colour group is on offense, when teams were given. */
  offenseTeam: number | null
  /** Players in the band at the line. */
  atLine: number
  /** 0–1. */
  confidence: number
}

const median = (v: readonly number[]) => {
  const s = [...v].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length === 0 ? 0 : s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

export function findSnapSpot(players: readonly SnapPlayer[]): FoundSnap | null {
  if (players.length < 10) return null
  const xs = players.map((p) => p.at.x)
  const midY = median(players.map((p) => p.at.y))
  // Densest band, 2.4 yd wide, among players near the middle of the field side to side.
  let bestX = 0
  let bestN = -1
  for (let x = Math.min(...xs); x <= Math.max(...xs); x += 0.25) {
    const n = players.filter(
      (p) => Math.abs(p.at.x - x) <= 1.2 && Math.abs(p.at.y - midY) <= 9,
    ).length
    if (n > bestN) {
      bestN = n
      bestX = x
    }
  }
  if (bestN < 6) return null
  const band = players.filter(
    (p) => Math.abs(p.at.x - bestX) <= 1.2 && Math.abs(p.at.y - midY) <= 9,
  )
  const losX = median(band.map((p) => p.at.x))
  const ballY = median(band.map((p) => p.at.y))

  // Which side is the defense: who is far off the ball.
  const deep = (s: 1 | -1) =>
    players.filter((p) => s * (p.at.x - losX) > 8.5 && Math.abs(p.at.y - ballY) < 22).length
  const geo = deep(1) - deep(-1)

  let direction: 1 | -1 = geo >= 0 ? 1 : -1
  let offenseTeam: number | null = null
  let confidence = Math.min(1, Math.abs(geo) / 2) * 0.6 + Math.min(1, bestN / 10) * 0.4

  const labelled = players.filter((p) => p.team === 0 || p.team === 1)
  if (labelled.length >= 10) {
    // Mean side of the line for each colour, among players off the line.
    const sideOf = (k: number) => {
      const off = labelled.filter((p) => p.team === k && Math.abs(p.at.x - losX) > 0.3)
      return off.length ? off.reduce((s, p) => s + Math.sign(p.at.x - losX), 0) / off.length : 0
    }
    const s0 = sideOf(0)
    const s1 = sideOf(1)
    if (Math.abs(s0 - s1) > 0.8) {
      // Each colour holds one side. The defense is the colour with players far off the ball,
      // or, when neither has any, the side the deep count above leaned to.
      const far = (k: number) =>
        labelled.filter((p) => p.team === k && Math.abs(p.at.x - losX) > 8.5).length
      const lean = far(0) - far(1)
      const defense = lean > 0 ? 0 : lean < 0 ? 1 : Math.sign(s0) === direction ? 0 : 1
      const defenseSide = defense === 0 ? s0 : s1
      direction = defenseSide > 0 ? 1 : -1
      offenseTeam = 1 - defense
      confidence = Math.max(confidence, lean !== 0 ? 0.8 : 0.5)
    }
  }
  return { spot: { losX, ballY, direction }, offenseTeam, atLine: bestN, confidence }
}
