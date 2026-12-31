import { describe, expect, it } from 'vitest'
import { defenseRoles } from '../src/vision/defenseRoles'
import { untangle } from '../src/vision/untangle'
import { cleanDiagram, cleanPath, isRun, simplify, type Rel } from '../src/chart/cleanDiagram'
import { stashImport, takeImport } from '../src/diagram/cleanImport'
import {
  defenseRead,
  stillAfterSnap,
  type AutoChart,
  type ChartedPlayer,
} from '../src/vision/autoChart'
import type { IdentityTrack, TrackResult } from '../src/vision/track'
import type { SnapSpot } from '../src/vision/seed'
import { layerOf } from '../src/editor/chartLayers'

const OL = [2.6, 1.3, 0, -1.3, -2.6]

describe('naming the defense by where it lines up', () => {
  const roles = (def: { id: string; dx: number; dy: number }[]) =>
    new Map([...defenseRoles(def, OL, { left: 2.6, right: -2.6 })].map(([k, v]) => [k, v.position]))

  it('calls a defender pressed on a wide receiver a corner, not an end', () => {
    const r = roles([
      { id: 'cbL', dx: 1, dy: 20 },
      { id: 'cbR', dx: 1.2, dy: -18 },
      { id: 'deL', dx: 1, dy: 4 },
      { id: 'dt', dx: 1, dy: 1 },
    ])
    expect(r.get('cbL')).toBe('CB')
    expect(r.get('cbR')).toBe('CB')
    expect(r.get('deL')).toBe('DE')
    expect(r.get('dt')).toBe('DT')
  })

  it('reads a 4-3 with two deep safeties', () => {
    const r = roles([
      { id: 'de1', dx: 1, dy: 4.5 },
      { id: 'dt1', dx: 1, dy: 1 },
      { id: 'dt2', dx: 1, dy: -1.5 },
      { id: 'de2', dx: 1, dy: -4.5 },
      { id: 'w', dx: 4.5, dy: 4 },
      { id: 'm', dx: 5, dy: 0 },
      { id: 's', dx: 4.5, dy: -4 },
      { id: 'cb1', dx: 6, dy: 16 },
      { id: 'cb2', dx: 6, dy: -16 },
      { id: 'fs', dx: 12, dy: 5 },
      { id: 'ss', dx: 11, dy: -6 },
    ])
    expect([...r.values()].sort()).toEqual(
      ['CB', 'CB', 'DE', 'DE', 'DT', 'DT', 'LB', 'LB', 'LB', 'S', 'S'].sort(),
    )
    expect(r.get('fs')).toBe('S')
    expect(r.get('m')).toBe('LB')
  })

  it('calls a lone tackle over the center a nose, and a slot defender a linebacker', () => {
    const r = roles([
      { id: 'nt', dx: 1, dy: 0.2 },
      { id: 'cb', dx: 5, dy: 18 },
      { id: 'nickel', dx: 4, dy: 10 },
    ])
    expect(r.get('nt')).toBe('NT')
    expect(r.get('cb')).toBe('CB')
    expect(r.get('nickel')).toBe('LB')
  })

  it('puts linebackers in the front 7 layer and safeties in the secondary', () => {
    const p = (position: 'LB' | 'S') => ({ ref: { side: 'theirs' as const, slot: 'x' }, position })
    expect(layerOf(p('LB') as never, 'offense')).toBe('front')
    expect(layerOf(p('S') as never, 'offense')).toBe('secondary')
  })
})

/** A straight-line track, a point every 0.1 s. */
function track(
  id: string,
  team: 'offense' | 'defense',
  pts: { x: number; y: number }[],
  mode: IdentityTrack['mode'] = 'track',
): IdentityTrack {
  return {
    id,
    team,
    position: team === 'offense' ? 'WR' : 'CB',
    mode,
    points: pts.map((p, i) => ({ t: i / 10, ...p, conf: 1, state: 'detected' as const })),
    lost: [],
  }
}

const line = (a: { x: number; y: number }, b: { x: number; y: number }, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    x: a.x + ((b.x - a.x) * i) / (n - 1),
    y: a.y + ((b.y - a.y) * i) / (n - 1),
  }))

describe('untangling two receivers who crossed', () => {
  // A runs up and to the right, B up and to the left; they cross at (10, 10) at frame 10.
  const A = line({ x: 0, y: 0 }, { x: 20, y: 20 }, 21)
  const B = line({ x: 0, y: 20 }, { x: 20, y: 0 }, 21)

  it('swaps the dots back when the tracker traded them at the crossing', () => {
    const swappedA = [...A.slice(0, 11), ...B.slice(11)]
    const swappedB = [...B.slice(0, 11), ...A.slice(11)]
    const { tracks, swaps } = untangle({
      t0: 0,
      players: [track('a', 'offense', swappedA), track('b', 'offense', swappedB)],
    })
    expect(swaps).toHaveLength(1)
    const a = tracks.players.find((p) => p.id === 'a')!
    expect(a.points[20]).toMatchObject({ x: 20, y: 20 })
  })

  it('leaves two clean crossing routes alone', () => {
    const { swaps } = untangle({
      t0: 0,
      players: [track('a', 'offense', A), track('b', 'offense', B)],
    })
    expect(swaps).toHaveLength(0)
  })

  it('never swaps players on different teams or linemen held to their spots', () => {
    const swappedA = [...A.slice(0, 11), ...B.slice(11)]
    const swappedB = [...B.slice(0, 11), ...A.slice(11)]
    expect(
      untangle({
        t0: 0,
        players: [track('a', 'offense', swappedA), track('b', 'defense', swappedB)],
      }).swaps,
    ).toHaveLength(0)
    expect(
      untangle({
        t0: 0,
        players: [track('a', 'offense', swappedA, 'template'), track('b', 'offense', swappedB)],
      }).swaps,
    ).toHaveLength(0)
  })
})

describe('cutting a path to clean legs', () => {
  it('keeps a stem and a break from a wobbly out route', () => {
    const path: Rel[] = []
    for (let i = 0; i <= 10; i++) path.push({ t: i / 10, dx: i, dy: i % 2 ? 0.3 : -0.3 })
    for (let i = 1; i <= 8; i++) path.push({ t: 1 + i / 10, dx: 10, dy: -i })
    const out = cleanPath(path, 3)
    expect(out).toHaveLength(3)
    expect(out[1]!.dx).toBeCloseTo(10, 0)
    expect(out[2]).toMatchObject({ dx: 10, dy: -8 })
  })

  it('keeps a straight line straight', () => {
    expect(
      simplify(
        [0, 1, 2, 3].map((i) => ({ t: i, dx: i, dy: 0 })),
        0.5,
      ),
    ).toHaveLength(2)
  })
})

describe('the Clean diagram', () => {
  const snap: SnapSpot = { losX: 50, ballY: 26.67, direction: 1 }
  const off = (id: string, at: { x: number; y: number }, to = at): IdentityTrack =>
    ({ ...track(id, 'offense', line(at, to, 31)) }) as IdentityTrack
  const players: {
    id: string
    role: ChartedPlayer['role']
    at: { x: number; y: number }
    to?: { x: number; y: number }
  }[] = [
    { id: 'lt', role: 'OL', at: { x: 49, y: 29.3 }, to: { x: 51, y: 29.3 } },
    { id: 'lg', role: 'OL', at: { x: 49, y: 28 } },
    { id: 'c', role: 'OL', at: { x: 49, y: 26.67 } },
    { id: 'rg', role: 'OL', at: { x: 49, y: 25.3 } },
    { id: 'rt', role: 'OL', at: { x: 49, y: 24 } },
    { id: 'qb', role: 'QB', at: { x: 45, y: 26.67 } },
    { id: 'rb', role: 'RB', at: { x: 43, y: 26.67 }, to: { x: 60, y: 30 } },
    { id: 'x', role: 'WR', at: { x: 49, y: 45 }, to: { x: 65, y: 45 } },
    { id: 'z', role: 'WR', at: { x: 49, y: 8 }, to: { x: 52, y: 8 } },
  ]
  const tracks: TrackResult = {
    t0: 0,
    players: [
      ...players.map((p) => off(p.id, p.at, p.to)),
      track('cb', 'defense', line({ x: 53, y: 8 }, { x: 52, y: 8 }, 31)),
      track('dt', 'defense', line({ x: 50.5, y: 27 }, { x: 50.5, y: 27 }, 31)),
    ],
  }
  const chart = (playType: AutoChart['playType']): AutoChart => ({
    formation: 'Gun 1x1',
    personnel: '10',
    backfield: 'gun',
    count: { left: 1, right: 1 },
    strength: 'balanced',
    playType,
    playTypeConfidence: 0.8,
    ...(isRun(playType) ? { carrierId: 'rb' } : {}),
    players: players.map((p) => ({
      id: p.id,
      role: p.role,
      side: p.at.y >= 26.67 ? 'left' : 'right',
      align: { dx: p.at.x - 50, dy: p.at.y - 26.67 },
      ...(p.role === 'WR' ? { route: 'go' as const } : {}),
    })),
    notes: [],
  })

  it('draws the line and the defense at their alignment only', () => {
    const d = cleanDiagram(tracks, snap, chart('dropback pass'))
    expect(d.players).toHaveLength(11)
    const linemen = d.players.filter((p) => ['lt', 'lg', 'c', 'rg', 'rt'].includes(p.slot ?? ''))
    expect(linemen).toHaveLength(5)
    expect(d.lines.some((l) => linemen.some((p) => p.id === l.playerId))).toBe(false)
    expect(
      d.lines.some((l) => d.players.find((p) => p.id === l.playerId)?.side === 'defense'),
    ).toBe(false)
    expect(d.players.find((p) => p.slot === 'c')?.square).toBe(true)
  })

  it('draws routes on a pass', () => {
    const d = cleanDiagram(tracks, snap, chart('dropback pass'))
    const x = d.players.find((p) => p.slot === 'x')!
    const route = d.lines.find((l) => l.playerId === x.id)!
    expect(route.type).toBe('route')
    // Sixteen yards downfield is up the page from the line.
    expect(route.points[route.points.length - 1]!.y).toBeLessThan(x.y)
  })

  it('draws the carrier and the blocks on a run', () => {
    const d = cleanDiagram(tracks, snap, chart('inside run left'))
    const rb = d.players.find((p) => p.slot === 'rb')!
    const z = d.players.find((p) => p.slot === 'z')!
    expect(d.lines.find((l) => l.playerId === rb.id)?.type).toBe('route')
    // The Z met the corner over him: a T-cap.
    expect(d.lines.find((l) => l.playerId === z.id)?.type).toBe('block')
  })

  it('keeps every point on the page', () => {
    const d = cleanDiagram(tracks, snap, chart('dropback pass'))
    for (const p of [...d.players, ...d.lines.flatMap((l) => l.points)]) {
      expect(p.x).toBeGreaterThanOrEqual(0)
      expect(p.x).toBeLessThanOrEqual(1)
      expect(p.y).toBeGreaterThanOrEqual(0)
      expect(p.y).toBeLessThanOrEqual(1)
    }
  })
})

describe('handing a Clean diagram to the play editor', () => {
  const memory = () => {
    const m = new Map<string, string>()
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    }
  }

  it('reads the stashed play once', () => {
    const store = memory()
    const diagram = { formation: 'Gun', players: [], lines: [], notes: [] }
    const key = stashImport('Play 103', diagram, store)!
    expect(takeImport(key, store)).toEqual({ name: 'Play 103', diagram })
    expect(takeImport(key, store)).toBeNull()
  })

  it('ignores a key that is not one', () => {
    expect(takeImport('../x', memory())).toBeNull()
  })
})

describe('the defense read for run or pass', () => {
  const snap = { losX: 30, ballY: 26.67, direction: 1 as const }
  const lb = (dx: number[]): IdentityTrack => ({
    id: `d:${dx[0]}`,
    team: 'defense',
    position: 'LB',
    mode: 'track',
    points: dx.map((x, i) => ({
      t: i * 0.5,
      x: 30 + x,
      y: 26,
      conf: 1,
      state: 'detected' as const,
    })),
    lost: [],
  })

  it('reads linebackers coming downhill as positive', () => {
    const read = defenseRead({ t0: 0, players: [lb([5, 4, 3, 2]), lb([6, 5, 4, 3])] }, snap)
    expect(read).toBeCloseTo(3, 5)
  })

  it('reads a drop as negative, and leaves out the line and the deep safety', () => {
    const line = lb([1, 1, 2, 3])
    const deep = lb([18, 18, 10, 5])
    const read = defenseRead({ t0: 0, players: [lb([5, 6, 7, 8]), line, deep] }, snap)
    expect(read).toBeCloseTo(-3, 5)
  })

  it('has nothing to read with no second level', () => {
    expect(defenseRead({ t0: 0, players: [] }, snap)).toBeNull()
  })

  it('flags a snap set too early, when nobody moves', () => {
    const still = { t0: 0, players: [lb([5, 5, 5, 5, 5]), lb([6, 6, 6.2, 6, 6])] }
    const moving = { t0: 0, players: [lb([5, 4, 3, 2, 1]), lb([6, 5, 4, 3, 2])] }
    expect(stillAfterSnap(still)).toBe(true)
    expect(stillAfterSnap(moving)).toBe(false)
  })
})
