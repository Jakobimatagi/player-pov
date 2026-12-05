/**
 * Seed the 22 at the snap (issue #102).
 *
 * Places the offense from a formation (the breakdown's OFF FORM, or the coach's pick from
 * `formations/library.ts` / the team's formation templates) and the defense from a defensive
 * look, in field yards, using the same alignment rules the compiler uses (`alignOrigins`), so
 * defenders anchored to receivers land where they would on the play card. The coach then drags
 * each dot onto its player (`moveSeed`), which gives every player a known identity at the snap.
 */

import { fieldConfig } from '../field/fieldConfig'
import { alignOrigins } from '../play/compileSource'
import type { LookSource, PlaySource } from '../play/sourceTypes'
import type { Point } from './calibrate'
import type { SeedPlayer } from './track'

export interface SnapSpot {
  /** Field x of the line of scrimmage (the ball's front tip), yards 0–120. */
  losX: number
  /** Field y of the ball, yards 0–53.333 (y = 0 the right sideline). */
  ballY: number
  /** +1 when the offense is moving toward x = 120, −1 toward x = 0. */
  direction: 1 | -1
}

/** Seed ids: `o:<slot>` for the offense and `d:<slot>` for the defense, so slots never clash. */
export function seedId(team: SeedPlayer['team'], slot: string): string {
  return `${team === 'offense' ? 'o' : 'd'}:${slot}`
}

/**
 * Every player of `offense` and `defense` at the snap, in field yards. Usually 11 + 11. The
 * looks' own coordinates (`dx` from the line, `dy` toward the offense's left) are turned to
 * face `snap.direction`.
 */
export function seedPlayers(
  offense: LookSource,
  defense: LookSource,
  snap: SnapSpot,
): SeedPlayer[] {
  if (offense.side !== 'offense') throw new Error('seedPlayers: offense look is not an offense')
  if (defense.side !== 'defense') throw new Error('seedPlayers: defense look is not a defense')
  // Lay the play out at a fixed spot, then move the offsets to the clip's own snap spot.
  const source: PlaySource = {
    sourceVersion: 1,
    name: 'seed',
    side: 'offense',
    ballSpot: { yardLine: 40, hash: 'M' },
    duration: 1,
    players: offense.players.map((p) => ({
      slot: p.slot,
      position: p.position,
      ...(p.jersey != null ? { jersey: p.jersey } : {}),
      // Offense formations are fixed yards from the ball; an anchor on one is ignored.
      align: { dx: p.align.dx, dy: p.align.dy },
      legs: [],
    })),
    ball: { snap: 'shotgun', segments: [] },
    adjustments: [],
  }
  const origins = alignOrigins(source, defense, fieldConfig())
  const place = (at: { x: number; y: number }): Point => ({
    x: snap.losX + snap.direction * (at.x - origins.los),
    y: snap.ballY + snap.direction * (at.y - origins.ballY),
  })
  const out: SeedPlayer[] = []
  for (const p of offense.players) {
    const at = origins.ours.get(p.slot)
    if (!at) continue
    out.push({
      id: seedId('offense', p.slot),
      team: 'offense',
      position: p.position,
      ...(p.jersey != null ? { jersey: p.jersey } : {}),
      at: place(at),
    })
  }
  for (const p of defense.players) {
    const at = origins.theirs.get(p.slot)
    if (!at) continue
    out.push({
      id: seedId('defense', p.slot),
      team: 'defense',
      position: p.position,
      ...(p.jersey != null ? { jersey: p.jersey } : {}),
      at: place(at),
    })
  }
  return out
}

/** The coach dragged one dot onto its player. Returns a new list; unknown ids change nothing. */
export function moveSeed(seeds: readonly SeedPlayer[], id: string, at: Point): SeedPlayer[] {
  return seeds.map((s) => (s.id === id ? { ...s, at: { x: at.x, y: at.y } } : s))
}
