/**
 * Find the ball at the snap with no tap: the line of scrimmage, the ball's spot across the
 * field and which way the offense is going, from where the players stand (field yards).
 *
 * - With jersey colours, the line of scrimmage is the gap between the two teams, in the middle
 *   of the field side to side. Without them, it is the thinnest band across the field holding
 *   the most players.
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

/** The line where the two colours separate, when both teams are known well enough. */
function byGap(players: readonly SnapPlayer[]): FoundSnap | null {
  const labelled = players.filter((p) => p.team === 0 || p.team === 1)
  const n0 = labelled.filter((p) => p.team === 0).length
  const n1 = labelled.length - n0
  if (n0 < 5 || n1 < 5) return null
  const midY = median(labelled.map((p) => p.at.y))
  // The middle of the field side to side, where both lines are; wide receivers and corners
  // can stand anywhere.
  const inner = labelled.filter((p) => Math.abs(p.at.y - midY) <= 14)
  if (inner.length < 8) return null
  const xs = inner.map((p) => p.at.x)
  let best = -1
  let bestC: number[] = []
  let bestO: 1 | -1 = 1
  for (const o of [1, -1] as const) {
    for (let c = Math.min(...xs); c <= Math.max(...xs); c += 0.2) {
      // Team 0 on the low side when o = 1.
      const score = inner.filter((p) =>
        p.team === 0 ? o * (p.at.x - c) < 0 : o * (p.at.x - c) > 0,
      ).length
      if (score > best) {
        best = score
        bestC = [c]
        bestO = o
      } else if (score === best && o === bestO) bestC.push(c)
    }
  }
  if (best < inner.length * 0.8) return null
  // The middle of the gap between the two lines.
  const c0 = median(bestC)
  const near = (k: number) =>
    inner
      .filter((p) => p.team === k)
      .map((p) => p.at.x)
      .sort((a, b) => Math.abs(a - c0) - Math.abs(b - c0))[0]
  const a = near(0)
  const b = near(1)
  const losX = a != null && b != null ? (a + b) / 2 : c0
  const atLine = inner.filter(
    (p) => Math.abs(p.at.x - losX) <= 2.2 && Math.abs(p.at.y - midY) <= 10,
  )
  const ballY = atLine.length ? median(atLine.map((p) => p.at.y)) : midY
  // Defense: the colour with players far off the ball.
  const far = (k: number) =>
    labelled.filter((p) => p.team === k && Math.abs(p.at.x - losX) > 8.5).length
  const lean = far(0) - far(1)
  const lowTeam = bestO === 1 ? 0 : 1
  // With no deep players either way, the colour with the deepest player is the defense.
  const deepest = (k: number) =>
    Math.max(0, ...labelled.filter((p) => p.team === k).map((p) => Math.abs(p.at.x - losX)))
  const defense = lean !== 0 ? (lean > 0 ? 0 : 1) : deepest(0) >= deepest(1) ? 0 : 1
  const direction: 1 | -1 = defense === lowTeam ? -1 : 1
  const confidence = Math.min(1, 0.4 + (lean !== 0 ? 0.3 : 0) + (best / inner.length - 0.8) * 1.5)
  return {
    spot: { losX, ballY, direction },
    offenseTeam: 1 - defense,
    atLine: atLine.length,
    confidence,
  }
}

/** Players of one team this close to its front count as lined up on the ball, yards. */
const ON_LINE = 1.9

/** The line of scrimmage as the gap between two colours. Null when they don't face each other. */
function betweenTeams(players: readonly SnapPlayer[]): FoundSnap | null {
  const of = (k: number) => players.filter((p) => p.team === k).map((p) => p.at)
  const teams = [of(0), of(1)] as const
  if (teams[0].length < 5 || teams[1].length < 5) return null
  let best: { wrong: number; score: number; out: FoundSnap } | null = null
  for (const off of [0, 1] as const) {
    for (const direction of [1, -1] as const) {
      const O = teams[off].map((p) => direction * p.x)
      const D = teams[1 - off]!.map((p) => direction * p.x)
      // The split with the fewest players on the wrong side of it.
      const cuts = [...O, ...D].sort((a, b) => a - b)
      for (let i = 1; i < cuts.length; i++) {
        const cut = (cuts[i - 1]! + cuts[i]!) / 2
        const wrong = O.filter((u) => u > cut).length + D.filter((u) => u < cut).length
        if (wrong > players.length * 0.2) continue
        const oFront = Math.max(...O.filter((u) => u <= cut), -Infinity)
        const dFront = Math.min(...D.filter((u) => u >= cut), Infinity)
        if (!Number.isFinite(oFront) || !Number.isFinite(dFront) || dFront - oFront > 5) continue
        const onO = O.filter((u) => u <= cut && u >= oFront - ON_LINE).length
        const onD = D.filter((u) => u >= cut && u <= dFront + ON_LINE).length
        const score = onO - onD - 2 * wrong
        if (onO < 5 || onO <= onD) continue
        if (best && score <= best.score) continue
        const losX = (direction * (oFront + dFront)) / 2
        // The ball is where players crowd: the busiest eight yards across, counting those near the
        // line and the backs behind it (a merged line can leave too few up front to tell).
        const near = players
          .filter((p) => {
            const u = direction * (p.at.x - losX)
            return Math.abs(u) <= 3 || (p.team === off && u < 0 && u >= -8)
          })
          .map((p) => p.at.y)
          .sort((a, b) => a - b)
        let crowd: number[] = []
        for (const y of near) {
          const w = near.filter((v) => v >= y && v <= y + 8)
          if (w.length > crowd.length) crowd = w
        }
        if (crowd.length < 3) continue
        best = {
          wrong,
          score,
          out: {
            spot: { losX, ballY: (crowd[0]! + crowd.at(-1)!) / 2, direction },
            offenseTeam: off,
            atLine: onO + onD,
            confidence: Math.max(0.3, Math.min(1, 0.5 + 0.1 * (onO - onD) - 0.1 * wrong)),
          },
        }
      }
    }
  }
  return best?.out ?? null
}

export function findSnapSpot(players: readonly SnapPlayer[]): FoundSnap | null {
  const gap = betweenTeams(players) ?? byGap(players)
  if (gap) return gap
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
