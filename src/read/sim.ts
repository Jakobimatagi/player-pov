import type { Position, Team } from '../play/types'
import { COVERAGE_INFO, type Coverage, type Shell } from './coverages'
import type { OffenseInput, Point } from './offense'

/**
 * Runs one snap: the offense's paths as given, and a defense that lines up in a shell
 * and plays its coverage after the snap. Man defenders trail their receiver by a
 * reaction lag; zone defenders drop to a landmark and then work to the receiver in
 * their area. Nothing here is random: the same offense, coverage and shell give the
 * same snap.
 */

export const SIM_DT = 0.05
export const SIM_DURATION = 4.5

export type DefRole =
  | { kind: 'rush'; win: boolean }
  | { kind: 'blitz' }
  | { kind: 'man'; target: number; lag: number }
  | {
      kind: 'zone'
      depth: 'deep' | 'under'
      x: number
      y: number
      radius: number
      /** Quarters safeties carry #2 when he goes vertical. */
      carry?: number
      /** Name of the area, for the recap. */
      area: string
    }

export interface SnapSim {
  name: string
  formation: string
  coverage: Coverage
  shell: Shell
  losX: number
  ballY: number
  pressureT: number
  duration: number
  dt: number
  steps: number
  count: number
  ids: string[]
  teams: Team[]
  positions: Position[]
  jerseys: number[]
  labels: string[]
  qb: number
  /** Eligible receivers, left to right as the QB sees them at the snap. */
  eligible: number[]
  roles: (DefRole | null)[]
  xs: Float32Array
  ys: Float32Array
}

export interface SnapSpec {
  offense: OffenseInput
  coverage: Coverage
  /** Show a different shell before the snap than the coverage usually shows. */
  disguise?: boolean
  /** 0 to 1; picks small alignment choices such as press or off corners. */
  flavor?: number
}

const DEF_SPEED: Partial<Record<Position, number>> = {
  CB: 7.7,
  S: 7.5,
  LB: 6.8,
  DE: 5.2,
  DT: 4.6,
}

export const DEFENSE_IDS = [
  'de_l',
  'dt_l',
  'dt_r',
  'de_r',
  'sam',
  'mike',
  'will',
  'cb_l',
  'cb_r',
  'ss',
  'fs',
] as const

const DEFENSE: Record<(typeof DEFENSE_IDS)[number], { position: Position; jersey: number }> = {
  de_l: { position: 'DE', jersey: 95 },
  dt_l: { position: 'DT', jersey: 93 },
  dt_r: { position: 'DT', jersey: 97 },
  de_r: { position: 'DE', jersey: 91 },
  sam: { position: 'LB', jersey: 54 },
  mike: { position: 'LB', jersey: 52 },
  will: { position: 'LB', jersey: 58 },
  cb_l: { position: 'CB', jersey: 21 },
  cb_r: { position: 'CB', jersey: 24 },
  ss: { position: 'S', jersey: 31 },
  fs: { position: 'S', jersey: 29 },
}

/** The shell a coverage shows, unless it is disguised. */
export function shellFor(coverage: Coverage, disguise: boolean): Shell {
  const usual = COVERAGE_INFO[coverage].shell
  if (!disguise) return usual
  if (usual === 'two-high') return 'one-high'
  if (usual === 'one-high') return 'two-high'
  return 'two-high'
}

const BACKS: readonly Position[] = ['RB', 'FB']

interface Numbering {
  /** +1 when the strength is the offense's left. */
  strong: number
  strongSide: number[]
  weakSide: number[]
  backs: number[]
}

/** Receivers by side, outside in. Strength is the side with more of them; ties go right. */
export function numberReceivers(offense: OffenseInput, ballY: number): Numbering {
  const p: Point = { x: 0, y: 0 }
  const left: { i: number; y: number }[] = []
  const right: { i: number; y: number }[] = []
  const backs: number[] = []
  offense.players.forEach((player, i) => {
    if (!player.eligible) return
    if (BACKS.includes(player.position)) {
      backs.push(i)
      return
    }
    player.at(0, p)
    if (p.y >= ballY) left.push({ i, y: p.y })
    else right.push({ i, y: p.y })
  })
  left.sort((a, b) => b.y - a.y)
  right.sort((a, b) => a.y - b.y)
  const strong = left.length > right.length ? 1 : -1
  return {
    strong,
    strongSide: (strong === 1 ? left : right).map((r) => r.i),
    weakSide: (strong === 1 ? right : left).map((r) => r.i),
    backs,
  }
}

export function simulateSnap(spec: SnapSpec): SnapSim {
  const { offense, coverage } = spec
  const flavor = spec.flavor ?? 0.5
  const L = offense.losX
  const B = offense.ballY
  const shell = shellFor(coverage, spec.disguise === true)
  const nOff = offense.players.length
  const count = nOff + DEFENSE_IDS.length
  const steps = Math.round(SIM_DURATION / SIM_DT) + 1
  const xs = new Float32Array(steps * count)
  const ys = new Float32Array(steps * count)
  const p: Point = { x: 0, y: 0 }

  // Offense first: its paths are fixed.
  for (let s = 0; s < steps; s += 1) {
    const t = s * SIM_DT
    offense.players.forEach((player, i) => {
      player.at(t, p)
      xs[s * count + i] = p.x
      ys[s * count + i] = p.y
    })
  }
  const offAt = (i: number, t: number, out: Point): Point => {
    const s = Math.min(steps - 1, Math.max(0, t / SIM_DT))
    const s0 = Math.floor(s)
    const s1 = Math.min(steps - 1, s0 + 1)
    const u = s - s0
    out.x = (xs[s0 * count + i] ?? 0) * (1 - u) + (xs[s1 * count + i] ?? 0) * u
    out.y = (ys[s0 * count + i] ?? 0) * (1 - u) + (ys[s1 * count + i] ?? 0) * u
    return out
  }

  const qb = offense.players.findIndex((player) => player.position === 'QB')
  const num = numberReceivers(offense, B)
  const sStr = num.strong
  const s1 = num.strongSide[0]
  const w1 = num.weakSide[0]
  const left1 = sStr === 1 ? s1 : w1
  const right1 = sStr === 1 ? w1 : s1

  // Pre-snap alignment.
  const start = new Map<string, Point>()
  const man = COVERAGE_INFO[coverage].family === 'man'
  const cbDepth = man
    ? flavor < 0.55
      ? 1.4
      : 5.5
    : coverage === 'cover3'
      ? 7.5
      : flavor < 0.5
        ? 6
        : 7
  const over = (receiver: number | undefined, fallbackY: number): Point => {
    if (receiver == null) return { x: L + cbDepth, y: fallbackY }
    offAt(receiver, 0, p)
    const inside = p.y > B ? -1 : 1
    return { x: L + cbDepth, y: p.y + inside * (man ? 0.8 : 1.2) }
  }
  start.set('de_l', { x: L + 1, y: B + 4.6 })
  start.set('dt_l', { x: L + 1, y: B + 1.4 })
  start.set('dt_r', { x: L + 1, y: B - 1.4 })
  start.set('de_r', { x: L + 1, y: B - 4.6 })
  start.set('sam', { x: L + 4.5, y: B + sStr * 5 })
  start.set('mike', { x: L + 5, y: B - sStr * 0.5 })
  start.set('will', { x: L + 4.5, y: B - sStr * 4.5 })
  start.set('cb_l', over(left1, B + 18))
  start.set('cb_r', over(right1, B - 18))
  if (shell === 'two-high') {
    start.set('ss', { x: L + 12, y: B + sStr * 9.5 })
    start.set('fs', { x: L + 12, y: B - sStr * 9.5 })
  } else if (shell === 'one-high') {
    start.set('fs', { x: L + 13, y: B - sStr * 1 })
    start.set('ss', { x: L + 7, y: B + sStr * 8 })
  } else {
    start.set('ss', { x: L + 6.5, y: B + sStr * 7 })
    start.set('fs', { x: L + 6.5, y: B - sStr * 6 })
  }

  // Post-snap jobs.
  const cbStrong = sStr === 1 ? 'cb_l' : 'cb_r'
  const cbWeak = sStr === 1 ? 'cb_r' : 'cb_l'
  const roles = new Map<string, DefRole>()
  const zone = (
    depth: 'deep' | 'under',
    dx: number,
    y: number,
    radius: number,
    area: string,
    carry?: number,
  ): DefRole => ({
    kind: 'zone',
    depth,
    x: L + dx,
    y,
    radius,
    area,
    ...(carry != null ? { carry } : {}),
  })
  const fourRush = () => {
    roles.set('de_l', { kind: 'rush', win: flavor >= 0.5 })
    roles.set('dt_l', { kind: 'rush', win: false })
    roles.set('dt_r', { kind: 'rush', win: false })
    roles.set('de_r', { kind: 'rush', win: flavor < 0.5 })
  }
  fourRush()
  let pressureT = 2.9
  if (coverage === 'cover2') {
    roles.set(cbStrong, zone('under', 6, B + sStr * 16, 6, 'flat'))
    roles.set(cbWeak, zone('under', 6, B - sStr * 16, 6, 'flat'))
    roles.set('ss', zone('deep', 19, B + sStr * 12, 12, 'deep half'))
    roles.set('fs', zone('deep', 19, B - sStr * 12, 12, 'deep half'))
    roles.set('sam', zone('under', 10, B + sStr * 9, 6, 'curl'))
    roles.set('will', zone('under', 10, B - sStr * 9, 6, 'curl'))
    roles.set('mike', zone('under', 10, B, 5, 'middle hook'))
  } else if (coverage === 'cover3') {
    roles.set(cbStrong, zone('deep', 17, B + sStr * 17, 9, 'deep third'))
    roles.set(cbWeak, zone('deep', 17, B - sStr * 17, 9, 'deep third'))
    roles.set('fs', zone('deep', 18, B, 9, 'deep middle'))
    roles.set('ss', zone('under', 7, B + sStr * 13, 6, 'curl to flat'))
    roles.set('sam', zone('under', 9, B + sStr * 5, 5, 'hook'))
    roles.set('mike', zone('under', 9, B - sStr * 4, 5, 'hook'))
    roles.set('will', zone('under', 7, B - sStr * 13, 6, 'curl to flat'))
  } else if (coverage === 'cover4') {
    const s2 = num.strongSide[1]
    const w2 = num.weakSide[1]
    roles.set(cbStrong, zone('deep', 15, B + sStr * 17, 8, 'deep quarter'))
    roles.set(cbWeak, zone('deep', 15, B - sStr * 17, 8, 'deep quarter'))
    roles.set('ss', zone('deep', 13, B + sStr * 7, 7, 'deep quarter', s2))
    roles.set('fs', zone('deep', 13, B - sStr * 7, 7, 'deep quarter', w2))
    roles.set('sam', zone('under', 6, B + sStr * 13, 6, 'curl to flat'))
    roles.set('will', zone('under', 6, B - sStr * 13, 6, 'curl to flat'))
    roles.set('mike', zone('under', 10, B, 5, 'middle hook'))
  } else {
    // Cover 1 and Cover 0: man on every receiver, leftovers in the hole or on the QB.
    const targets = [
      num.strongSide[0],
      num.weakSide[0],
      num.strongSide[1],
      num.weakSide[1],
      num.strongSide[2],
      num.backs[0],
      num.weakSide[2],
      num.strongSide[3],
      num.backs[1],
    ].filter((i): i is number => i != null)
    const fixed: [string, number | undefined][] = [
      [cbStrong, num.strongSide[0]],
      [cbWeak, num.weakSide[0]],
      ['ss', num.strongSide[1]],
      ['will', num.weakSide[1]],
    ]
    const pool = coverage === 'cover0' ? ['sam', 'mike', 'fs'] : ['sam', 'mike']
    const lagOf = (id: string) =>
      DEFENSE[id as (typeof DEFENSE_IDS)[number]].position === 'CB'
        ? 0.3
        : DEFENSE[id as (typeof DEFENSE_IDS)[number]].position === 'S'
          ? 0.36
          : 0.4
    const taken = new Set<number>()
    const free: string[] = []
    for (const [id, target] of fixed) {
      if (target == null) free.push(id)
      else {
        roles.set(id, { kind: 'man', target, lag: lagOf(id) })
        taken.add(target)
      }
    }
    const rest = [...free, ...pool]
    for (const target of targets) {
      if (taken.has(target)) continue
      const id = rest.shift()
      if (id == null) break
      roles.set(id, { kind: 'man', target, lag: lagOf(id) })
      taken.add(target)
    }
    if (coverage === 'cover1') {
      roles.set('fs', zone('deep', 18, B, 14, 'deep middle'))
      const rat = rest.shift()
      if (rat != null) roles.set(rat, zone('under', 8, B, 6, 'hole'))
      for (const id of rest) roles.set(id, { kind: 'blitz' })
      pressureT = rest.length > 0 ? 2.6 : 2.8
    } else {
      for (const id of rest) roles.set(id, { kind: 'blitz' })
      pressureT = 2.15
    }
  }

  // Run the defense.
  const defBase = nOff
  const cur: Point[] = DEFENSE_IDS.map((id) => ({ ...(start.get(id) as Point) }))
  const qbSpot = (t: number) => (qb >= 0 ? offAt(qb, t, { x: 0, y: 0 }) : { x: L - 6.5, y: B })
  const r: Point = { x: 0, y: 0 }
  const lagged: Point = { x: 0, y: 0 }
  for (let s = 0; s < steps; s += 1) {
    const t = s * SIM_DT
    DEFENSE_IDS.forEach((id, k) => {
      const here = cur[k] as Point
      if (s > 0) {
        const role = roles.get(id) as DefRole
        const speed = DEF_SPEED[DEFENSE[id].position] ?? 6.5
        const want = desired(role, here, t)
        const dx = want.x - here.x
        const dy = want.y - here.y
        const dist = Math.hypot(dx, dy)
        const max = speed * SIM_DT
        if (dist <= max) {
          here.x = want.x
          here.y = want.y
        } else {
          here.x += (dx / dist) * max
          here.y += (dy / dist) * max
        }
      }
      xs[s * count + defBase + k] = here.x
      ys[s * count + defBase + k] = here.y
    })
  }

  function desired(role: DefRole, here: Point, t: number): Point {
    if (role.kind === 'rush' || role.kind === 'blitz') {
      const q = qbSpot(Math.min(t, 0.6))
      if (role.kind === 'rush' && !role.win) {
        // Engaged with the line: a step or two into the pocket and no further.
        return { x: Math.max(L - 1.6, here.x - 0.2), y: here.y + (q.y - here.y) * 0.02 }
      }
      const u = Math.min(1, t / pressureT)
      const stop = { x: q.x + 1.1, y: q.y + (here.y > q.y ? 0.7 : -0.7) }
      if (u >= 1) return stop
      // Rushers bend to arrive just as the pocket's time runs out.
      const remain = Math.max(SIM_DT, pressureT - t)
      const need = Math.hypot(stop.x - here.x, stop.y - here.y) / remain
      const k = Math.min(
        1,
        (need * SIM_DT) / Math.max(1e-6, Math.hypot(stop.x - here.x, stop.y - here.y)),
      )
      return { x: here.x + (stop.x - here.x) * k, y: here.y + (stop.y - here.y) * k }
    }
    if (role.kind === 'man') {
      offAt(role.target, Math.max(0, t - role.lag), lagged)
      offAt(role.target, t, r)
      const inside = r.y > B ? -0.7 : 0.7
      // Off coverage keeps a cushion until the receiver closes it.
      const cushion = Math.max(0, here.x - r.x) > 3 && t < 0.8 ? 0.6 : 0
      return { x: lagged.x + cushion, y: lagged.y + inside }
    }
    // Zone: drop first, then work to the threat in the area.
    const land = { x: role.x, y: role.y }
    if (t < 0.7) return land
    if (role.carry != null) {
      offAt(role.carry, t, r)
      if (r.x > L + 8) return { x: Math.max(r.x + 1.5, land.x - 2), y: r.y }
    }
    let best = -1
    let bestScore = -Infinity
    offense.players.forEach((player, i) => {
      if (!player.eligible) return
      offAt(i, t, r)
      if (role.depth === 'deep') {
        if (r.x < L + 9 || Math.abs(r.y - land.y) > role.radius + 2) return
        const score = r.x
        if (score > bestScore) {
          bestScore = score
          best = i
        }
      } else {
        if (r.x > land.x + 7 || r.x < L - 2) return
        const d = Math.hypot(r.x - land.x, r.y - land.y)
        if (d > role.radius + 4) return
        const score = -d
        if (score > bestScore) {
          bestScore = score
          best = i
        }
      }
    })
    if (best < 0) return land
    offAt(best, t, r)
    const lateral = Math.max(-role.radius, Math.min(role.radius, r.y - land.y))
    if (role.depth === 'deep') {
      return { x: Math.max(land.x - 1, r.x + 3), y: land.y + lateral * 0.35 }
    }
    return { x: Math.min(land.x + 3, Math.max(L + 2, r.x - 1.2)), y: land.y + lateral }
  }

  const ids = [...offense.players.map((player) => player.id), ...DEFENSE_IDS]
  const teams: Team[] = [
    ...offense.players.map((): Team => 'offense'),
    ...DEFENSE_IDS.map((): Team => 'defense'),
  ]
  const positions = [
    ...offense.players.map((player) => player.position),
    ...DEFENSE_IDS.map((id) => DEFENSE[id].position),
  ]
  const jerseys = [
    ...offense.players.map((player) => player.jersey),
    ...DEFENSE_IDS.map((id) => DEFENSE[id].jersey),
  ]
  const labels = [
    ...offense.players.map((player) => player.label),
    ...DEFENSE_IDS.map((id) => id.toUpperCase()),
  ]
  const eligible = offense.players
    .map((player, i) => ({ player, i }))
    .filter(({ player }) => player.eligible)
    .sort((a, b) => (ys[b.i] ?? 0) - (ys[a.i] ?? 0))
    .map(({ i }) => i)

  return {
    name: offense.name,
    formation: offense.formation,
    coverage,
    shell,
    losX: L,
    ballY: B,
    pressureT,
    duration: SIM_DURATION,
    dt: SIM_DT,
    steps,
    count,
    ids,
    teams,
    positions,
    jerseys,
    labels,
    qb,
    eligible,
    roles: [...offense.players.map(() => null), ...DEFENSE_IDS.map((id) => roles.get(id) ?? null)],
    xs,
    ys,
  }
}

/** A player's spot at time t, between simulation steps. */
export function simAt(sim: SnapSim, i: number, t: number, out: Point): Point {
  const s = Math.min(sim.steps - 1, Math.max(0, t / sim.dt))
  const s0 = Math.floor(s)
  const s1 = Math.min(sim.steps - 1, s0 + 1)
  const u = s - s0
  out.x = (sim.xs[s0 * sim.count + i] ?? 0) * (1 - u) + (sim.xs[s1 * sim.count + i] ?? 0) * u
  out.y = (sim.ys[s0 * sim.count + i] ?? 0) * (1 - u) + (sim.ys[s1 * sim.count + i] ?? 0) * u
  return out
}

export function defenderSpeed(position: Position): number {
  return DEF_SPEED[position] ?? 6.5
}
