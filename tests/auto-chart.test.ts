import { describe, expect, it } from 'vitest'
import { autoChart, classifyRoute } from '../src/vision/autoChart'
import type { SnapSpot } from '../src/vision/seed'
import type { IdentityTrack, TrackResult } from '../src/vision/track'

const snap: SnapSpot = { losX: 40, ballY: 26.67, direction: 1 }

type Wp = [t: number, dx: number, dy: number]

/** A track through ball-relative waypoints, sampled at 10 fps, straight between them. */
function player(id: string, team: 'offense' | 'defense', wps: Wp[], end = 4): IdentityTrack {
  const points = []
  for (let t = 0; t <= end + 1e-9; t += 0.1) {
    let i = wps.findIndex((w) => w[0] >= t)
    if (i < 0) i = wps.length - 1
    const b = wps[i]!
    const a = wps[Math.max(0, i - 1)]!
    const f = b[0] === a[0] ? 1 : Math.min(1, (t - a[0]) / (b[0] - a[0]))
    const dx = a[1] + (b[1] - a[1]) * f
    const dy = a[2] + (b[2] - a[2]) * f
    points.push({ t, x: snap.losX + dx, y: snap.ballY + dy, conf: 1, state: 'detected' as const })
  }
  return { id, team, position: 'WR', mode: 'track', points, lost: [] }
}

const still = (dx: number, dy: number): Wp[] => [[0, dx, dy]]

function line(step: number): IdentityTrack[] {
  return [-4, -2, 0, 2, 4].map((dy, i) =>
    player(`ol${i}`, 'offense', [
      [0, -0.5, dy],
      [1, -0.5 + step, dy],
      [4, -0.5 + step, dy],
    ]),
  )
}

describe('classifyRoute', () => {
  const route = (wps: [number, number][]) => {
    const pts: { up: number; out: number }[] = []
    for (let i = 1; i < wps.length; i++) {
      const [u0, o0] = wps[i - 1]!
      const [u1, o1] = wps[i]!
      for (let k = 0; k < 10; k++)
        pts.push({ up: u0 + ((u1 - u0) * k) / 10, out: o0 + ((o1 - o0) * k) / 10 })
    }
    pts.push({ up: wps.at(-1)![0], out: wps.at(-1)![1] })
    return classifyRoute(pts, 'WR').route
  }
  it('names the common routes', () => {
    expect(
      route([
        [0, 0],
        [20, 0],
      ]),
    ).toBe('go')
    expect(
      route([
        [0, 0],
        [2, 0],
        [7, -6],
      ]),
    ).toBe('slant')
    expect(
      route([
        [0, 0],
        [10, 0],
        [10, 6],
      ]),
    ).toBe('out')
    expect(
      route([
        [0, 0],
        [5, 0],
        [5, 5],
      ]),
    ).toBe('quick-out')
    expect(
      route([
        [0, 0],
        [12, 0],
        [12, -10],
      ]),
    ).toBe('dig')
    expect(
      route([
        [0, 0],
        [11, 0],
        [20, -7],
      ]),
    ).toBe('post')
    expect(
      route([
        [0, 0],
        [10, 0],
        [16, 8],
      ]),
    ).toBe('corner')
    expect(
      route([
        [0, 0],
        [12, 0],
        [10.5, -0.5],
      ]),
    ).toBe('curl')
    expect(
      route([
        [0, 0],
        [6, 0],
        [5, 0],
      ]),
    ).toBe('hitch')
    expect(
      route([
        [0, 0],
        [1, -3],
        [2, -12],
      ]),
    ).toBe('drag')
  })
})

describe('autoChart', () => {
  it('reads a gun 2x2 dropback with four routes', () => {
    const tracks: TrackResult = {
      t0: 0,
      players: [
        ...line(-1),
        player('qb', 'offense', [
          [0, -5, 0],
          [1.5, -8, 0],
          [4, -8, 0],
        ]),
        player('rb', 'offense', [
          [0, -5, -1.5],
          [1, -4, -2],
          [4, -4, -2],
        ]),
        player('x', 'offense', [
          [0, -0.5, 20],
          [2, 18, 20],
          [4, 30, 20],
        ]),
        player('h', 'offense', [
          [0, -1, 10],
          [0.6, 2, 10],
          [2, 7, 4],
        ]),
        player('z', 'offense', [
          [0, -0.5, -20],
          [1.5, 10, -20],
          [2.5, 10, -26],
        ]),
        player('y', 'offense', [
          [0, -1, -10],
          [1.8, 12, -10],
          [3, 12, 0],
        ]),
        player('cb', 'defense', still(6, 20)),
      ],
    }
    const chart = autoChart(tracks, snap)!
    expect(chart.backfield).toBe('gun')
    expect(chart.count).toEqual({ left: 2, right: 2 })
    expect(chart.formation).toBe('Gun 2x2')
    expect(chart.personnel).toBe('10')
    expect(chart.playType).toBe('dropback pass')
    const routes = Object.fromEntries(
      chart.players.filter((p) => p.route).map((p) => [p.id, p.route]),
    )
    expect(routes).toMatchObject({ x: 'go', h: 'slant', z: 'out', y: 'dig' })
  })

  it('reads an under-center run to the right', () => {
    const tracks: TrackResult = {
      t0: 0,
      players: [
        ...line(1.5),
        player('qb', 'offense', [
          [0, -1, 0],
          [0.6, -2, -1],
          [4, -3, -1],
        ]),
        player('rb', 'offense', [
          [0, -6, 0],
          [1, -3, -2],
          [1.8, 1, -3],
          [4, 6, -4],
        ]),
        player('te', 'offense', [
          [0, -0.7, -6],
          [1, 1, -6],
          [4, 1.5, -6],
        ]),
        player('x', 'offense', [
          [0, -0.5, 18],
          [1, 2, 18],
          [4, 2.5, 18],
        ]),
        player('z', 'offense', [
          [0, -0.5, -18],
          [1, 2, -18],
          [4, 3, -18],
        ]),
        player('fb', 'offense', [
          [0, -3.5, 0],
          [1, -1, -2],
          [4, 0, -2],
        ]),
      ],
    }
    const chart = autoChart(tracks, snap)!
    expect(chart.backfield).toBe('under center')
    expect(chart.personnel).toBe('21')
    expect(chart.formation.startsWith('Under center I')).toBe(true)
    expect(chart.playType).toBe('inside run right')
  })
})

describe('findSnapSpot', () => {
  it('finds the line, the ball and the way the offense goes', async () => {
    const { findSnapSpot } = await import('../src/vision/autoBall')
    const los = 42
    const ball = 30
    const off = [
      ...[-4, -2, 0, 2, 4].map((dy) => ({ x: los - 0.6, y: ball + dy })),
      { x: los - 5, y: ball },
      { x: los - 5, y: ball - 1.5 },
      { x: los - 0.8, y: ball + 20 },
      { x: los - 0.8, y: ball - 20 },
      { x: los - 1, y: ball + 10 },
      { x: los - 1, y: ball - 10 },
    ]
    const def = [
      ...[-3, -1, 1, 3].map((dy) => ({ x: los + 0.8, y: ball + dy })),
      { x: los + 5, y: ball - 3 },
      { x: los + 5, y: ball },
      { x: los + 5, y: ball + 3 },
      { x: los + 6, y: ball + 20 },
      { x: los + 6, y: ball - 20 },
      { x: los + 13, y: ball + 8 },
      { x: los + 13, y: ball - 8 },
    ]
    // The offense is going toward low x here: flip both teams across the line.
    const flip = (p: { x: number; y: number }) => ({ x: 2 * los - p.x, y: p.y })
    const players = [
      ...off.map((p) => ({ at: flip(p), team: 1 })),
      ...def.map((p) => ({ at: flip(p), team: 0 })),
    ]
    const found = findSnapSpot(players)!
    expect(found.spot.direction).toBe(-1)
    expect(Math.abs(found.spot.losX - los)).toBeLessThan(1)
    expect(Math.abs(found.spot.ballY - ball)).toBeLessThan(1.5)
    expect(found.offenseTeam).toBe(1)
    // Without colours the deep safeties still say which side is the defense.
    const blind = findSnapSpot(players.map((p) => ({ at: p.at })))!
    expect(blind.spot.direction).toBe(-1)
  })

  it('finds the gap between the teams when the defense crowds the box', async () => {
    const { findSnapSpot } = await import('../src/vision/autoBall')
    const los = 50
    const ball = 26
    // Gun, linemen half a yard off the ball; defense with a stacked box of six a few yards off.
    const off = [
      ...[-4, -2, 0, 2, 4].map((dy) => ({ x: los - 0.7, y: ball + dy })),
      { x: los - 5, y: ball },
      { x: los - 5, y: ball + 1.5 },
      { x: los - 1, y: ball + 19 },
      { x: los - 1, y: ball - 19 },
      { x: los - 1, y: ball + 12 },
      { x: los - 1, y: ball - 12 },
    ]
    const def = [
      ...[-3, -1, 1, 3].map((dy) => ({ x: los + 1, y: ball + dy })),
      ...[-4, -2, 0, 2, 4, 6].map((dy) => ({ x: los + 4.5, y: ball + dy })),
      { x: los + 14, y: ball },
    ]
    const found = findSnapSpot([
      ...off.map((at) => ({ at, team: 0 })),
      ...def.map((at) => ({ at, team: 1 })),
    ])!
    expect(Math.abs(found.spot.losX - (los + 0.15))).toBeLessThan(0.6)
    expect(found.spot.direction).toBe(1)
    expect(found.offenseTeam).toBe(0)
  })
})
