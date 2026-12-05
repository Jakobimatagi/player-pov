/**
 * Guess the offense's formation at the snap and put the seed dots on the players (issue #106).
 *
 * The players found at the snap are projected to yards. Each candidate formation (the team's
 * templates, the presets and the formation library) is laid out from the snap spot the same way
 * seeding does, and matched to the offense's detections with the Hungarian method; the formation
 * whose spots sit closest to real players wins. The result is compared with the breakdown's
 * OFF FORM so the coach sees when Hudl and the film disagree.
 *
 * `snapSeedsToPlayers` then moves every seed (both teams) onto the detection assigned to it, so
 * the coach drags only the dots that landed on the wrong player. Pure.
 */
import type { Point } from './calibrate'
import type { SnapSpot } from './seed'
import { hungarian, type SeedPlayer } from './track'

export interface FormationCandidate {
  name: string
  /** Ball-relative spots: dx downfield from the line (negative = backfield), dy toward the offense's left. */
  players: readonly { slot: string; align: { dx: number; dy: number } }[]
}

export interface FormationScore {
  name: string
  /** Mean yards from each formation spot to the player matched to it (capped per spot). */
  meanError: number
  /** Spots with a player within `near` yards. */
  matched: number
}

export interface FormationGuess {
  best: FormationScore | null
  ranked: FormationScore[]
  /** The breakdown's formation is the best match (or within `tie` yards of it). Null if it named none. */
  agreesWithBreakdown: boolean | null
  /** The breakdown's formation as found among the candidates, if it was. */
  breakdown: FormationScore | null
}

const CAP = 4
const NEAR = 1.5

/** Field point of a ball-relative spot, facing the clip's direction. */
export function spotOnField(spot: { dx: number; dy: number }, snap: SnapSpot): Point {
  // dy is toward the offense's left: with the offense moving +x, its left is +y.
  return { x: snap.losX + snap.direction * spot.dx, y: snap.ballY + snap.direction * spot.dy }
}

/** Detections on the offense's side of the ball (behind the line, give or take a yard). */
export function offenseSide(points: readonly Point[], snap: SnapSpot): Point[] {
  return points.filter((p) => snap.direction * (p.x - snap.losX) <= 1)
}

/**
 * Rows × (players + one "no player" column per row), so there are never fewer columns than rows
 * and a row may go unmatched at cost `none`.
 */
function padded(rows: number[][], none: number): number[][] {
  const n = rows.length
  return rows.map((row) => [...row, ...Array.from({ length: n }, () => none)])
}

function costMatrix(spots: readonly Point[], players: readonly Point[]): number[][] {
  return padded(
    spots.map((s) => players.map((p) => Math.min(CAP, Math.hypot(p.x - s.x, p.y - s.y)))),
    CAP,
  )
}

/** How well one formation fits the players found at the snap. */
export function scoreFormation(
  formation: FormationCandidate,
  players: readonly Point[],
  snap: SnapSpot,
): FormationScore {
  const spots = formation.players.map((p) => spotOnField(p.align, snap))
  if (spots.length === 0) return { name: formation.name, meanError: CAP, matched: 0 }
  if (players.length === 0) return { name: formation.name, meanError: CAP, matched: 0 }
  const cost = costMatrix(spots, players)
  const assign = hungarian(cost)
  let total = 0
  let matched = 0
  spots.forEach((_, i) => {
    const j = assign[i] ?? -1
    const c = j >= 0 && j < players.length ? cost[i]![j]! : CAP
    total += c
    if (c <= NEAR) matched++
  })
  return { name: formation.name, meanError: total / spots.length, matched }
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

export function guessFormation(
  candidates: readonly FormationCandidate[],
  players: readonly Point[],
  snap: SnapSpot,
  options: { breakdownName?: string | null; tie?: number } = {},
): FormationGuess {
  const offense = offenseSide(players, snap)
  const ranked = candidates
    .map((f) => scoreFormation(f, offense, snap))
    .sort((a, b) => a.meanError - b.meanError || b.matched - a.matched)
  const best = ranked[0] ?? null
  const wanted = options.breakdownName ? norm(options.breakdownName) : null
  const breakdown = wanted ? (ranked.find((r) => norm(r.name) === wanted) ?? null) : null
  const tie = options.tie ?? 0.15
  return {
    best,
    ranked,
    breakdown,
    agreesWithBreakdown:
      wanted == null || best == null
        ? null
        : breakdown != null && breakdown.meanError <= best.meanError + tie,
  }
}

/**
 * Move each seed onto the player found nearest its spot, one player per seed (Hungarian, gated
 * at `maxDistance` yards). Seeds with no player close enough stay where they were. Returns the
 * new seeds and how many were moved.
 */
export function snapSeedsToPlayers(
  seeds: readonly SeedPlayer[],
  players: readonly Point[],
  maxDistance = 2.5,
): { seeds: SeedPlayer[]; moved: number } {
  if (seeds.length === 0 || players.length === 0) return { seeds: [...seeds], moved: 0 }
  const BIG = 1e6
  // An unmatched seed costs a little more than the farthest allowed match.
  const cost = padded(
    seeds.map((s) =>
      players.map((p) => {
        const d = Math.hypot(p.x - s.at.x, p.y - s.at.y)
        return d <= maxDistance ? d : BIG
      }),
    ),
    maxDistance + 1,
  )
  const assign = hungarian(cost)
  let moved = 0
  const out = seeds.map((s, i) => {
    const j = assign[i] ?? -1
    if (j < 0 || j >= players.length || cost[i]![j]! >= BIG) return { ...s }
    moved++
    const p = players[j]!
    return { ...s, at: { x: p.x, y: p.y } }
  })
  return { seeds: out, moved }
}
