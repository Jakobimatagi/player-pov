import { compilePlay } from '../play/compile'
import { samplePlayer } from '../play/sample'
import type { PlayFile, PlayerPose, Position } from '../play/types'
import type { OffenseInput, Point } from './offense'

/**
 * A coach's own play as the offense in the read game: each offensive player runs the
 * path the coach drew, from the snap on. The defense comes from the game.
 */

const ELIGIBLE: ReadonlySet<Position> = new Set(['WR', 'TE', 'RB', 'FB'])

export interface TeamOffense {
  offense: OffenseInput
  /** Slot ids of the receivers, left to right as the QB sees them. */
  receivers: string[]
}

export function teamOffense(file: PlayFile): TeamOffense | null {
  const offensePlayers = file.players.filter((player) => player.team === 'offense')
  if (!offensePlayers.some((player) => player.position === 'QB')) return null
  if (!offensePlayers.some((player) => ELIGIBLE.has(player.position))) return null
  const play = compilePlay(file)
  const pose: PlayerPose = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, speed: 0 }
  const players: OffenseInput['players'] = []
  play.ids.forEach((id, index) => {
    if (play.teams[index] !== 'offense') return
    const position = play.positions[index] ?? 'WR'
    players.push({
      id,
      position,
      jersey: play.jerseys[index] ?? 0,
      label: id.toUpperCase().slice(0, 4),
      eligible: ELIGIBLE.has(position),
      at: (t: number, out: Point) => {
        samplePlayer(play, index, Math.min(Math.max(t, 0), play.meta.duration), 1, pose)
        out.x = pose.x
        out.y = pose.y
        return out
      },
    })
  })
  const start: Point = { x: 0, y: 0 }
  const receivers = players
    .filter((player) => player.eligible)
    .map((player) => ({ id: player.id, y: player.at(0, start).y }))
    .sort((a, b) => b.y - a.y)
    .map((row) => row.id)
  return {
    offense: {
      name: file.meta.name,
      formation: file.meta.offenseFormation ?? '',
      losX: file.meta.lineOfScrimmageX,
      ballY: file.meta.ballY,
      players,
    },
    receivers,
  }
}
