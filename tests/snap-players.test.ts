import { describe, expect, it } from 'vitest'
import { findSnapSpot } from '../src/vision/autoBall'
import {
  isReferee,
  mergeCrop,
  mergeTiles,
  missingLinemen,
  specialTeams,
  tilesOver,
  inBounds,
  wrongShirts,
} from '../src/vision/snapPlayers'

function shirt(stripe: boolean) {
  const w = 20
  const h = 40
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = stripe ? (Math.floor(x / 2) % 2 ? 240 : 20) : 200
      const i = (y * w + x) * 4
      data[i] = data[i + 1] = data[i + 2] = v
      data[i + 3] = 255
    }
  return { img: { width: w, height: h, data }, box: { x: 0, y: 0, w, h } }
}

describe('snap players', () => {
  it('spots a referee by his stripes', () => {
    const a = shirt(true)
    const b = shirt(false)
    expect(isReferee(a.img, a.box)).toBe(true)
    expect(isReferee(b.img, b.box)).toBe(false)
  })

  it('knows a kickoff and a punt', () => {
    const kick = Array.from({ length: 10 }, (_, i) => ({ x: 35, y: 3 + i * 5 }))
    expect(specialTeams(kick, null)).toBe('kickoff')
    const spot = { losX: 40, ballY: 26, direction: 1 as const }
    const punt = [...[-4, -2, 0, 2, 4].map((dy) => ({ x: 39.4, y: 26 + dy })), { x: 26, y: 26 }]
    expect(specialTeams(punt, spot)).toBe('punt or field goal')
    const gun = [...[-4, -2, 0, 2, 4].map((dy) => ({ x: 39.4, y: 26 + dy })), { x: 35, y: 26 }]
    expect(specialTeams(gun, spot)).toBeNull()
    // A scrimmage line with receivers split wide is not a kickoff.
    const line = [
      ...[-4, -2, 0, 2, 4, -3, -1, 1, 3].map((dy) => ({ x: 40, y: 26 + dy })),
      { x: 40.5, y: 6 },
      { x: 40.5, y: 47 },
    ]
    expect(specialTeams(line, null)).toBeNull()
  })

  it('fills the linemen the detector merged', () => {
    const spot = { losX: 40, ballY: 26, direction: 1 as const }
    // Guard and tackle on the right came out as one box.
    const seen = [
      { x: 39.4, y: 28.8 },
      { x: 39.4, y: 27.4 },
      { x: 39.4, y: 26 },
      { x: 39.4, y: 23.9 },
    ]
    const fill = missingLinemen(seen, spot).map((m) => m.pos)
    expect(fill).toHaveLength(1)
    expect(['RG', 'RT']).toContain(fill[0])
  })

  it('takes the closer look at the line when it found more players', () => {
    const crop = { x: 100, y: 100, w: 100, h: 60 }
    const coarse = [
      { box: { x: 120, y: 110, w: 30, h: 40 }, score: 0.8 },
      { box: { x: 10, y: 10, w: 10, h: 20 }, score: 0.9 },
    ]
    const fine = [
      { box: { x: 120, y: 110, w: 14, h: 40 }, score: 0.7 },
      { box: { x: 135, y: 110, w: 14, h: 40 }, score: 0.6 },
    ]
    expect(mergeCrop(coarse, fine, crop)).toHaveLength(3)
  })

  it('splits merged linemen with close-ups', () => {
    const tiles = tilesOver({ x: 0, y: 0, w: 1280, h: 720 }, 640)
    expect(tiles.length).toBeGreaterThanOrEqual(4)
    const coarse = [
      { box: { x: 100, y: 100, w: 60, h: 80 }, score: 0.8 },
      { box: { x: 900, y: 300, w: 30, h: 60 }, score: 0.9 },
    ]
    const tile = {
      rect: { x: 0, y: 0, w: 640, h: 400 },
      dets: [
        { box: { x: 102, y: 100, w: 28, h: 80 }, score: 0.7 },
        { box: { x: 132, y: 100, w: 28, h: 80 }, score: 0.7 },
      ],
    }
    expect(mergeTiles(coarse, [tile])).toHaveLength(3)
  })
})

describe('a real trips play, linemen merged (field yards read off film)', () => {
  // White has the ball going toward low x. Only three of its linemen came out as boxes.
  const white = [
    [53, 29], [53, 34], [53, 36], [53, 45], [53, 7], [54, 18], [54, 23], [57, 32], [57, 34],
  ] // prettier-ignore
  const red = [
    [41, 19], [41, 32], [46, 19], [47, 28], [47, 35], [47, 39], [47, 9], [49, 43], [51, 33], [51, 36],
  ] // prettier-ignore
  const players = [
    ...red.map(([x, y]) => ({ at: { x: x!, y: y! }, team: 0 })),
    ...white.map(([x, y]) => ({ at: { x: x!, y: y! }, team: 1 })),
  ]

  it('finds the ball between the two teams and who has it', () => {
    const found = findSnapSpot(players)!
    expect(found.spot.direction).toBe(-1)
    expect(found.offenseTeam).toBe(1)
    expect(Math.abs(found.spot.losX - 52)).toBeLessThan(1)
    expect(Math.abs(found.spot.ballY - 33)).toBeLessThan(2.5)
  })

  it('does not take the offense strung across the field for a kickoff', () => {
    expect(
      specialTeams(
        players.map((p) => p.at),
        null,
      ),
    ).toBeNull()
  })
})

describe('who counts as a player', () => {
  it('leaves out the bench', () => {
    expect(inBounds({ x: 45, y: 53.6 })).toBe(false)
    expect(inBounds({ x: 45, y: 45.5 })).toBe(true)
  })

  it('leaves out a grey shirt among red ones, and judges nobody by white', () => {
    const red = { r: 185, g: 104, b: 108 }
    const white = { r: 225, g: 223, b: 222 }
    const official = { r: 126, g: 113, b: 112 }
    const shirts = [red, red, red, red, red, official, white, white, white, white, white]
    const odd = wrongShirts(shirts, [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1])
    expect(odd.map((v, i) => (v ? i : -1)).filter((i) => i >= 0)).toEqual([5])
  })
})
