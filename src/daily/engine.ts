import {
  CENTER,
  type Coverage,
  dist,
  lerp,
  type Protection,
  type Pt,
  type Shell,
  SHELL_OF,
  type ThrowType,
} from './field'
import { buildOffense, conceptById, type Runner, runnerAt } from './plays'

/**
 * One snap of the 2D game: the offense runs its routes, the defense plays its coverage
 * and its rush, and the protection the player picked decides who comes free. Nothing is
 * random here, so everyone who makes the same choices gets the same play.
 */

export interface SnapSpec {
  conceptId: string
  mirror: boolean
  coverage: Coverage
  /** Show the other shell before the snap, then rotate. */
  disguise: boolean
  /** Bring one more rusher than the coverage usually does. */
  blitz: boolean
  /** The extra rusher comes from the strong side. */
  blitzStrong: boolean
  /** Blitzers walk up before the snap where the player can see them. */
  tell: boolean
  /** Corners in press when the coverage is man. */
  press: boolean
  down: number
  distance: number
}

export type DefPos = 'DL' | 'LB' | 'CB' | 'S'

export type Role =
  | { kind: 'rush'; free: boolean; arrive: number }
  | { kind: 'man'; target: number; lag: number }
  | { kind: 'zone'; deep: boolean; at: Pt; radius: number; carry?: number }

export interface Defender {
  id: string
  label: string
  pos: DefPos
  start: Pt
  role: Role
}

export interface Snap {
  spec: SnapSpec
  protection: Protection
  offense: Runner[]
  /** Offense indices the QB can throw to, left to right. */
  eligible: number[]
  /** The back stays in to block. */
  backIn: boolean
  defense: Defender[]
  /** The rusher who gets to the QB first, and when. */
  sacker: number
  pressureT: number
  freeRushers: number
  shellShown: Shell
  strong: 1 | -1
  /** Defender spots, one row per step. */
  dt: number
  steps: number
  xs: Float32Array
  ds: Float32Array
}

export const SNAP_SECONDS = 5
const DT = 1 / 30
const REACT = 0.25
const REACT_MAN = 0.6

const SPEED: Record<DefPos, number> = { DL: 5.4, LB: 6.4, CB: 7.1, S: 7.0 }

export const QB_START: Pt = { x: CENTER, d: -5 }
export const QB_SET: Pt = { x: CENTER, d: -7 }

export function qbAt(t: number): Pt {
  const u = Math.min(1, t / 0.6)
  return lerp(QB_START, QB_SET, u * (2 - u))
}

const LINE = [-4, -2, 0, 2, 4]

/** The five linemen: set at the line, then a step back into the pass set. */
export function linemenAt(t: number): Pt[] {
  const u = Math.min(1, t / 0.6)
  return LINE.map((dx) => ({ x: CENTER + dx, d: -1 - 1.2 * u }))
}

const DEFENSE: { id: string; label: string; pos: DefPos }[] = [
  { id: 'de_l', label: 'E', pos: 'DL' },
  { id: 'dt_l', label: 'T', pos: 'DL' },
  { id: 'dt_r', label: 'T', pos: 'DL' },
  { id: 'de_r', label: 'E', pos: 'DL' },
  { id: 'sam', label: 'S', pos: 'LB' },
  { id: 'mike', label: 'M', pos: 'LB' },
  { id: 'will', label: 'W', pos: 'LB' },
  { id: 'cb_l', label: 'C', pos: 'CB' },
  { id: 'cb_r', label: 'C', pos: 'CB' },
  { id: 'ss', label: '$', pos: 'S' },
  { id: 'fs', label: 'F', pos: 'S' },
]

export function flipShell(shell: Shell): Shell {
  return shell === 'two-high' ? 'one-high' : 'two-high'
}

export function buildSnap(spec: SnapSpec, protection: Protection): Snap {
  const offense = buildOffense(conceptById(spec.conceptId), spec.mirror)
  const backIn = protection === 'max'
  const rbIndex = offense.findIndex((runner) => runner.slot === 'RB')

  // Number the receivers by side, outside in. Strength is the side with more of them.
  const wide = offense
    .map((runner, i) => ({ runner, i }))
    .filter(({ runner }) => runner.slot !== 'RB')
  const right = wide.filter(({ runner }) => runner.start.x > CENTER)
  const left = wide.filter(({ runner }) => runner.start.x <= CENTER)
  right.sort((a, b) => b.runner.start.x - a.runner.start.x)
  left.sort((a, b) => a.runner.start.x - b.runner.start.x)
  const strong: 1 | -1 = left.length > right.length ? -1 : 1
  const strongSide = (strong === 1 ? right : left).map(({ i }) => i)
  const weakSide = (strong === 1 ? left : right).map(({ i }) => i)
  const s = strong
  const C = CENTER
  const coverage = spec.coverage
  const man = coverage === 'cover0' || coverage === 'cover1'
  const shellShown = spec.disguise ? flipShell(SHELL_OF[coverage]) : SHELL_OF[coverage]

  const at = (i: number, t: number) => runnerAt(offense[i] as Runner, t)

  // Pre-snap spots.
  const start = new Map<string, Pt>()
  start.set('de_l', { x: C - 4.6, d: 1 })
  start.set('dt_l', { x: C - 1.4, d: 1 })
  start.set('dt_r', { x: C + 1.4, d: 1 })
  start.set('de_r', { x: C + 4.6, d: 1 })
  start.set('sam', { x: C + s * 5, d: 4.5 })
  start.set('mike', { x: C - s * 0.5, d: 5 })
  start.set('will', { x: C - s * 4.5, d: 4.5 })
  const cbDepth = man ? (spec.press ? 1.2 : 6) : coverage === 'cover2' ? 5 : 7
  const over = (i: number | undefined, fallback: number): Pt => {
    if (i == null) return { x: fallback, d: cbDepth }
    const x = (offense[i] as Runner).start.x
    return { x: x + (x > C ? -1 : 1), d: cbDepth }
  }
  const leftOne = (s === 1 ? weakSide : strongSide)[0]
  const rightOne = (s === 1 ? strongSide : weakSide)[0]
  start.set('cb_l', over(leftOne, 6))
  start.set('cb_r', over(rightOne, C * 2 - 6))
  if (shellShown === 'two-high') {
    start.set('ss', { x: C + s * 10, d: 12 })
    start.set('fs', { x: C - s * 10, d: 12 })
  } else if (shellShown === 'one-high') {
    start.set('fs', { x: C, d: 13 })
    start.set('ss', { x: C + s * 8, d: 7.5 })
  } else {
    start.set('ss', { x: C + s * 7, d: 6 })
    start.set('fs', { x: C - s * 6, d: 6 })
  }

  // Jobs after the snap.
  const roles = new Map<string, Role>()
  const zone = (deep: boolean, dx: number, d: number, radius: number, carry?: number): Role => ({
    kind: 'zone',
    deep,
    at: { x: C + dx, d },
    radius,
    ...(carry != null ? { carry } : {}),
  })
  const cbStrong = s === 1 ? 'cb_r' : 'cb_l'
  const cbWeak = s === 1 ? 'cb_l' : 'cb_r'
  const blitzers: string[] = []
  const hole = zone(false, 0, 7, 6)

  if (man) {
    const fixed: [string, number | undefined][] = [
      [cbStrong, strongSide[0]],
      [cbWeak, weakSide[0]],
      ['ss', strongSide[1]],
      ['will', weakSide[1]],
    ]
    const targets = [strongSide[2], weakSide[2], rbIndex].filter((i): i is number => i != null)
    const pool = coverage === 'cover0' ? ['sam', 'mike', 'fs'] : ['sam', 'mike']
    const lag = (id: string) =>
      id.startsWith('cb') ? 0.28 : id === 'ss' || id === 'fs' ? 0.34 : 0.4
    const free: string[] = []
    for (const [id, target] of fixed) {
      if (target == null) free.push(id)
      else roles.set(id, { kind: 'man', target, lag: lag(id) })
    }
    const rest = [...free, ...pool]
    for (const target of targets) {
      const id = rest.shift()
      if (id == null) break
      // A man defender whose back stays in to block sits in the hole instead.
      roles.set(id, target === rbIndex && backIn ? hole : { kind: 'man', target, lag: lag(id) })
    }
    if (coverage === 'cover1') {
      roles.set('fs', zone(true, 0, 18, 14))
      const robber = rest.shift()
      if (robber != null) {
        if (spec.blitz) blitzers.push(robber)
        else roles.set(robber, hole)
      }
    }
    blitzers.push(...rest)
  } else {
    if (coverage === 'cover2') {
      roles.set(cbStrong, zone(false, s * 15, 5, 6))
      roles.set(cbWeak, zone(false, -s * 15, 5, 6))
      roles.set('ss', zone(true, s * 12, 19, 12))
      roles.set('fs', zone(true, -s * 12, 19, 12))
      roles.set('sam', zone(false, s * 9, 10, 6))
      roles.set('will', zone(false, -s * 9, 10, 6))
      roles.set('mike', zone(false, 0, 10, 5))
    } else if (coverage === 'cover3') {
      roles.set(cbStrong, zone(true, s * 17, 17, 9))
      roles.set(cbWeak, zone(true, -s * 17, 17, 9))
      roles.set('fs', zone(true, 0, 18, 9))
      roles.set('ss', zone(false, s * 13, 7, 6))
      roles.set('sam', zone(false, s * 5, 9, 5))
      roles.set('mike', zone(false, -s * 4, 9, 5))
      roles.set('will', zone(false, -s * 13, 7, 6))
    } else {
      roles.set(cbStrong, zone(true, s * 17, 15, 8))
      roles.set(cbWeak, zone(true, -s * 17, 15, 8))
      roles.set('ss', zone(true, s * 7, 13, 7, strongSide[1]))
      roles.set('fs', zone(true, -s * 7, 13, 7, weakSide[1]))
      roles.set('sam', zone(false, s * 13, 6, 6))
      roles.set('will', zone(false, -s * 13, 6, 6))
      roles.set('mike', zone(false, 0, 10, 5))
    }
    if (spec.blitz) blitzers.push(spec.blitzStrong ? 'sam' : 'will')
  }

  // Blitzers who show it walk up into the line before the snap.
  for (const id of blitzers) {
    const here = start.get(id) as Pt
    const x = C + Math.max(-6.5, Math.min(6.5, here.x - C))
    if (spec.tell) start.set(id, { x, d: 2.2 })
  }

  // Who comes free: count rushers on each side against the blockers there.
  const rushIds = ['de_l', 'dt_l', 'dt_r', 'de_r', ...blitzers]
  const sideOf = (id: string) => ((start.get(id) as Pt).x < C ? -1 : 1)
  const blockers = {
    left: protection === 'right' ? 2 : 3,
    right: protection === 'left' ? 2 : 3,
  }
  const freeIds: string[] = []
  for (const side of [-1, 1] as const) {
    const here = rushIds.filter((id) => sideOf(id) === side)
    const extra = here.length - (side === -1 ? blockers.left : blockers.right)
    // Blitzers are the ones nobody picks up, then the end.
    const order = [...here.filter((id) => blitzers.includes(id)), side === -1 ? 'de_l' : 'de_r']
    freeIds.push(...order.slice(0, Math.max(0, extra)))
  }
  const freeRushers = freeIds.length
  const pressureT = freeRushers === 0 ? (backIn ? 4.1 : 3.7) : freeRushers === 1 ? 2.25 : 1.8
  let sackerId = freeIds[0]
  if (sackerId == null) {
    const leftCount = rushIds.filter((id) => sideOf(id) === -1).length
    sackerId = leftCount > rushIds.length - leftCount ? 'de_l' : 'de_r'
  }
  for (const id of rushIds) {
    const free = freeIds.includes(id) || id === sackerId
    roles.set(id, { kind: 'rush', free, arrive: pressureT })
  }

  const defense: Defender[] = DEFENSE.map((d) => ({
    ...d,
    start: start.get(d.id) as Pt,
    role: roles.get(d.id) as Role,
  }))
  const sacker = defense.findIndex((d) => d.id === sackerId)

  // Run the defense.
  const steps = Math.round(SNAP_SECONDS / DT) + 1
  const n = defense.length
  const xs = new Float32Array(steps * n)
  const ds = new Float32Array(steps * n)
  const cur = defense.map((d) => ({ ...d.start }))
  const rbBlock = (t: number): Pt => {
    const rb = offense[rbIndex] as Runner
    const leftRush = rushIds.filter((id) => sideOf(id) === -1).length
    const toward = leftRush > rushIds.length - leftRush ? -1 : 1
    return lerp(rb.start, { x: C + toward * 3.2, d: -5.4 }, Math.min(1, t / 0.5))
  }
  for (let step = 0; step < steps; step += 1) {
    const t = step * DT
    defense.forEach((d, k) => {
      const here = cur[k] as Pt
      if (step > 0) {
        if (d.role.kind === 'rush') {
          const p = rushAt(d, t, sideOf(d.id))
          here.x = p.x
          here.d = p.d
        } else {
          const want = desired(d.role, here, t)
          const dx = want.x - here.x
          const dd = want.d - here.d
          const gap = Math.hypot(dx, dd)
          const max = SPEED[d.pos] * DT
          if (gap <= max) {
            here.x = want.x
            here.d = want.d
          } else {
            here.x += (dx / gap) * max
            here.d += (dd / gap) * max
          }
        }
      }
      xs[step * n + k] = here.x
      ds[step * n + k] = here.d
    })
  }

  function rushAt(d: Defender, t: number, side: number): Pt {
    const role = d.role as Extract<Role, { kind: 'rush' }>
    if (role.free) {
      const target = { x: QB_SET.x + side * 0.7, d: QB_SET.d + 0.9 }
      const u = Math.min(1, Math.max(0, (t - 0.1) / (role.arrive - 0.1)))
      // The edge rusher bends around the corner.
      const mid = { x: d.start.x + side * 1.5, d: -2.5 }
      const a = lerp(d.start, mid, u)
      const b = lerp(mid, target, u)
      return lerp(a, b, u)
    }
    const engage = { x: d.start.x + (C - d.start.x) * 0.1, d: -1.4 }
    if (t < 0.6) return lerp(d.start, engage, t / 0.6)
    return { x: engage.x, d: -1.4 - Math.min(1, (t - 0.6) / 4) * 1.4 }
  }

  function desired(role: Role, here: Pt, t: number): Pt {
    if (role.kind === 'man') {
      const lagged = at(role.target, Math.max(0, t - role.lag))
      const now = at(role.target, t)
      const inside = now.x > C ? -0.6 : 0.6
      const cushion = here.d - now.d > 3 && t < 0.8 ? 0.6 : 0
      return { x: lagged.x + inside, d: lagged.d + cushion }
    }
    if (role.kind === 'rush') return here
    const land = role.at
    if (t < 0.7) return land
    if (role.carry != null) {
      const r = at(role.carry, t)
      if (r.d > 8) return { x: r.x, d: Math.max(r.d + 1.5, land.d - 2) }
    }
    let best: Pt | null = null
    let bestScore = -Infinity
    offense.forEach((runner, i) => {
      if (i === rbIndex && backIn) return
      const r = at(i, t)
      if (role.deep) {
        if (r.d < 9 || Math.abs(r.x - land.x) > role.radius + 2) return
        if (r.d > bestScore) {
          bestScore = r.d
          best = r
        }
      } else {
        if (r.d > land.d + 7 || r.d < -2) return
        const gap = dist(r, land)
        if (gap > role.radius + 4) return
        if (-gap > bestScore) {
          bestScore = -gap
          best = r
        }
      }
      void runner
    })
    if (best == null) return land
    const r: Pt = best
    const lateral = Math.max(-role.radius, Math.min(role.radius, r.x - land.x))
    if (role.deep) return { x: land.x + lateral * 0.35, d: Math.max(land.d - 1, r.d + 3) }
    return { x: land.x + lateral, d: Math.min(land.d + 3, Math.max(2, r.d - 1.2)) }
  }

  const eligible = offense
    .map((runner, i) => ({ runner, i }))
    .filter(({ runner }) => !(runner.slot === 'RB' && backIn))
    .sort((a, b) => a.runner.start.x - b.runner.start.x)
    .map(({ i }) => i)

  const snap: Snap = {
    spec,
    protection,
    offense,
    eligible,
    backIn,
    defense,
    sacker,
    pressureT,
    freeRushers,
    shellShown,
    strong,
    dt: DT,
    steps,
    xs,
    ds,
  }
  blockingBack.set(snap, rbBlock)
  return snap
}

const blockingBack = new WeakMap<Snap, (t: number) => Pt>()

/** Where offensive player i is at time t. */
export function offenseAt(snap: Snap, i: number, t: number): Pt {
  const runner = snap.offense[i] as Runner
  if (runner.slot === 'RB' && snap.backIn) return blockingBack.get(snap)?.(t) ?? runner.start
  return runnerAt(runner, t)
}

/** Where defender k is at time t, before anyone reacts to a throw. */
export function defenderAt(snap: Snap, k: number, t: number): Pt {
  const n = snap.defense.length
  const s = Math.min(snap.steps - 1, Math.max(0, t / snap.dt))
  const s0 = Math.floor(s)
  const s1 = Math.min(snap.steps - 1, s0 + 1)
  const u = s - s0
  return {
    x: (snap.xs[s0 * n + k] ?? 0) * (1 - u) + (snap.xs[s1 * n + k] ?? 0) * u,
    d: (snap.ds[s0 * n + k] ?? 0) * (1 - u) + (snap.ds[s1 * n + k] ?? 0) * u,
  }
}

// ---------------------------------------------------------------- the throw

export interface Flight {
  from: Pt
  to: Pt
  t0: number
  T: number
  type: ThrowType
  target: number
}

export type Result = 'complete' | 'breakup' | 'tipped' | 'pick' | 'sack' | 'away'

export interface Outcome {
  result: Result
  yards: number
  flight: Flight | null
  /** The defender who made the play on the ball, if one did. */
  by: number | null
}

const BULLET = { base: 0.05, speed: 24, peak: 1.2 }
const TOUCH = { base: 0.15, speed: 17, peak: 6 }

export function ballHeight(type: ThrowType, u: number): number {
  const peak = type === 'bullet' ? BULLET.peak : TOUCH.peak
  return 2 + 4 * peak * u * (1 - u)
}

/** Lead the receiver: where he will be when the ball gets there. */
export function planFlight(snap: Snap, target: number, type: ThrowType, t0: number): Flight {
  const from = qbAt(t0)
  const k = type === 'bullet' ? BULLET : TOUCH
  let T = k.base + dist(from, offenseAt(snap, target, t0)) / k.speed
  let to = offenseAt(snap, target, t0 + T)
  for (let i = 0; i < 4; i += 1) {
    T = k.base + dist(from, to) / k.speed
    to = offenseAt(snap, target, t0 + T)
  }
  return { from, to, t0, T, type, target }
}

/** Where defender k is once the ball is in the air: after a beat, he breaks on the catch spot. */
export function reactAt(snap: Snap, k: number, flight: Flight, t: number): Pt {
  const def = snap.defense[k] as Defender
  const r = react(snap, k)
  if (def.role.kind === 'rush' || t <= flight.t0 + r) return defenderAt(snap, k, t)
  if (def.role.kind === 'man' && def.role.target === flight.target) return defenderAt(snap, k, t)
  const from = defenderAt(snap, k, flight.t0 + r)
  const gap = dist(from, flight.to)
  const run = Math.min(gap, SPEED[def.pos] * BREAK * (t - flight.t0 - r))
  return gap === 0 ? from : lerp(from, flight.to, run / gap)
}

/** Breaking on a thrown ball is a little slower than a defender's top speed. */
const BREAK = 0.92

/**
 * How many yards the defender is short of the catch spot when the ball gets there;
 * negative means he is there first. The man defender on the target keeps trailing him.
 */
function room(snap: Snap, k: number, flight: Flight): number {
  const def = snap.defense[k] as Defender
  if (def.role.kind === 'man' && def.role.target === flight.target) {
    return dist(defenderAt(snap, k, flight.t0 + flight.T), flight.to) - 0.4
  }
  const r = react(snap, k)
  const from = defenderAt(snap, k, flight.t0 + r)
  return dist(from, flight.to) - SPEED[def.pos] * BREAK * Math.max(0, flight.T - r)
}

/** The defender is between the QB and the catch spot, so he can catch it, not just knock it down. */
function undercuts(snap: Snap, k: number, flight: Flight): boolean {
  const at = defenderAt(snap, k, flight.t0 + react(snap, k))
  const len = dist(flight.from, flight.to) || 1
  const ux = (flight.to.x - flight.from.x) / len
  const ud = (flight.to.d - flight.from.d) / len
  const along = (at.x - flight.from.x) * ux + (at.d - flight.from.d) * ud
  const across = Math.abs((at.x - flight.from.x) * ud - (at.d - flight.from.d) * ux)
  return along < len - 1 && across < 3
}

/** Man defenders watch their own receiver, so they are slower to break on a throw elsewhere. */
function react(snap: Snap, k: number): number {
  return (snap.defense[k] as Defender).role.kind === 'man' ? REACT_MAN : REACT
}

export function resolveThrow(snap: Snap, target: number, type: ThrowType, t0: number): Outcome {
  const flight = planFlight(snap, target, type, t0)
  const cover = snap.defense
    .map((d, k) => ({ d, k }))
    .filter(({ d }) => d.role.kind !== 'rush')
    .map(({ k }) => k)

  // A bullet stays low, so a defender sitting in its path can get a hand on it.
  if (type === 'bullet') {
    let tipped: number | null = null
    for (let u = 0.15; u <= 0.86; u += 0.05) {
      const ball = lerp(flight.from, flight.to, u)
      if (dist(ball, flight.to) < 3) break
      for (const k of cover) {
        if (room(snap, k, flight) < 2) continue
        const gap = dist(reactAt(snap, k, flight, t0 + u * flight.T), ball)
        if (gap < 0.8) return { result: 'pick', yards: 0, flight, by: k }
        if (gap < 1.3 && tipped == null) tipped = k
      }
    }
    if (tipped != null) return { result: 'tipped', yards: 0, flight, by: tipped }
  }

  let closest = -1
  let space = Infinity
  for (const k of cover) {
    const r = room(snap, k, flight)
    if (r < space) {
      space = r
      closest = k
    }
  }
  const air = dist(flight.from, flight.to)
  const needed = type === 'bullet' && air > 24 ? 1.8 : 0.6
  if (space < -2 && undercuts(snap, closest, flight)) {
    return { result: 'pick', yards: 0, flight, by: closest }
  }
  if (space < needed) return { result: 'breakup', yards: 0, flight, by: closest }
  const afterCatch = Math.min(20, Math.max(0, (space - needed) * 1.6))
  return {
    result: 'complete',
    yards: Math.round(flight.to.d + afterCatch),
    flight,
    by: null,
  }
}

export const SACK_YARDS = -7

export function sackOutcome(): Outcome {
  return { result: 'sack', yards: SACK_YARDS, flight: null, by: null }
}

export function awayOutcome(): Outcome {
  return { result: 'away', yards: 0, flight: null, by: null }
}
