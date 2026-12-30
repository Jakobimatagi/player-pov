import { describe, expect, it } from 'vitest'
import { legSeconds, playLength, spotAt } from '../src/editor/chartPlayback'

const pts = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 5 },
]

describe('chart playback', () => {
  it('uses a leg’s own time, then its speed, then a jog', () => {
    expect(legSeconds({ to: { dx: 10, dy: 0 }, dur: 2 }, pts[0]!, pts[1]!)).toBe(2)
    expect(legSeconds({ to: { dx: 10, dy: 0 }, speed: 5 }, pts[0]!, pts[1]!)).toBe(2)
    expect(legSeconds({ to: { dx: 6, dy: 0 } }, { x: 0, y: 0 }, { x: 6, y: 0 })).toBe(1)
  })

  it('moves a player along his legs and holds the end', () => {
    const legs = [
      { to: { dx: 10, dy: 0 }, dur: 2 },
      { to: { dx: 0, dy: 5 }, dur: 1 },
    ]
    expect(spotAt(pts, legs, 0)).toEqual({ x: 0, y: 0 })
    expect(spotAt(pts, legs, 1)).toEqual({ x: 5, y: 0 })
    expect(spotAt(pts, legs, 2.5)).toEqual({ x: 10, y: 2.5 })
    expect(spotAt(pts, legs, 9)).toEqual({ x: 10, y: 5 })
    expect(spotAt([{ x: 3, y: 4 }], [], 2)).toEqual({ x: 3, y: 4 })
  })

  it('runs as long as the longest player', () => {
    const players = [
      {
        ref: { side: 'ours' as const, slot: 'wr' },
        position: 'WR' as const,
        jersey: 1,
        points: pts,
        labels: [],
      },
    ]
    const source = {
      duration: 1,
      players: [
        {
          slot: 'wr',
          legs: [
            { to: { dx: 10, dy: 0 }, dur: 2 },
            { to: { dx: 0, dy: 5 }, dur: 1.5 },
          ],
        },
      ],
    }
    expect(playLength(players, source as never, { players: [] } as never)).toBeCloseTo(3.5, 5)
  })
})
