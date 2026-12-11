import {
  CENTER,
  type Coverage,
  dist,
  lerp,
  type Protection,
  type Pt,
  type Shell,
  type ThrowType,
} from './field'
import { buildOffense, conceptById, type Runner, runnerAt } from './plays'
import { COVERAGE_RULES, type Landmark, LANDMARKS, type Spot, type ZoneName } from './rules'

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
  /** Yards to the goal line. Older snaps have none and play from midfield. */
  toGoal?: number
  /**
   * The field ends at the back of the end zone: nobody runs past the end line. Snaps from
   * before it came in play on an open field, so their saved results stay the same.
   */
  bounded?: boolean
}

/** The end line, ten yards past the goal line, when the snap has one. */
export function endLineOf(spec: SnapSpec): number | null {
  return spec.bounded === true && spec.toGoal != null ? spec.toGoal + 10 : null
}

/** How far inside the end line a defender can stand. */
const END_LINE_DEFENSE = 0.3

export type DefPos = 'DL' | 'LB' | 'CB' | 'S'

export type Role =
  | { kind: 'rush'; free: boolean; arrive: number }
  | {
      kind: 'man'
      target: number
      lag: number
      cushion: number
      /**
       * A pressed corner turns and runs with the release, playing where the receiver is
       * headed. A break back to the ball leaves the corner a step past it.
       */
      press?: boolean
    }
  | {
      kind: 'zone'
      deep: boolean
      at: Pt
      radius: number
      carry?: number
      squeeze: boolean
      width: number
    }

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

export const SNAP_SECONDS = 7
const DT = 1 / 30
const REACT = 0.25
const REACT_MAN = 0.6
/** Deep defenders read the quarterback from far off, so they find the ball a beat later. */
const REACT_DEEP = 0.4
/** How fast an off man defender closes the cushion, yards a second. */
const CLOSE = 2
/**
 * A pressed corner who runs with the receiver keeps going for this long after he sees the
 * receiver stop, and ends up this many yards past the break before he can drive back on it.
 */
const PRESS_PLANT = 0.5
const PRESS_OVERRUN = 1.5
const PRESS_STEP = 0.05
/** How far a receiver has to come back toward the ball before it counts as a break. */
const PRESS_BREAK = 0.2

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
  const endLine = endLineOf(spec)
  const offense = buildOffense(conceptById(spec.conceptId), spec.mirror, endLine ?? undefined)
  const deepest = endLine == null ? Infinity : endLine - END_LINE_DEFENSE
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
  const rule = COVERAGE_RULES[coverage]
  const man = rule.family === 'man'
  const blitzing = coverage === 'cover0' || (spec.blitz && rule.canBlitz)
  const shellShown = spec.disguise ? flipShell(rule.shell) : rule.shell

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
  const cbDepth = man && spec.press ? 1.2 : rule.cornerDepth
  // Played days keep the old press, where the corner shadowed every step and won every break.
  const pressing = man && spec.press && spec.bounded === true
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

  // Jobs after the snap, straight from the coverage rules.
  const roles = new Map<string, Role>()
  const zone = (name: ZoneName): Role => {
    const mark: Landmark = LANDMARKS[name]
    const carry = mark.carry == null ? undefined : (mark.dx > 0 ? strongSide : weakSide)[1]
    return {
      kind: 'zone',
      deep: mark.deep,
      at: { x: C + s * mark.dx, d: mark.d },
      radius: mark.radius,
      squeeze: mark.squeeze === true,
      width: mark.width ?? 1,
      ...(carry != null ? { carry } : {}),
    }
  }
  const idOf: Record<Spot, string> = {
    cbStrong: s === 1 ? 'cb_r' : 'cb_l',
    cbWeak: s === 1 ? 'cb_l' : 'cb_r',
    ss: 'ss',
    fs: 'fs',
    sam: 'sam',
    mike: 'mike',
    will: 'will',
  }
  const blitzers: string[] = []
  const hole = zone('hole')
  const lag = (id: string) => (id.startsWith('cb') ? 0.28 : id === 'ss' || id === 'fs' ? 0.34 : 0.4)
  // Off coverage keeps a cushion over the receiver that closes as the route goes on, so a
  // route that stops short of it is open before the defender can drive on it.
  const manOn = (id: string, target: number): Role => {
    const gap = (start.get(id) as Pt).d - (offense[target] as Runner).start.d
    const role: Role = { kind: 'man', target, lag: lag(id), cushion: Math.max(0, gap - 1) }
    return pressing && id.startsWith('cb') ? { ...role, press: true } : role
  }

  // Fixed jobs first: zones, and man on #1 and #2. A man defender with nobody at that
  // number joins the ones who take whoever is left.
  const free: { id: string; extra: 'rush' | 'robber' }[] = []
  const rest: { id: string; extra: 'rush' | 'robber' }[] = []
  const restExtra = Object.values(rule.jobs).find(
    (job): job is Extract<typeof job, { man: 'rest' }> => 'man' in job && job.man === 'rest',
  )?.extra
  for (const [spot, job] of Object.entries(rule.jobs) as [Spot, (typeof rule.jobs)[Spot]][]) {
    const id = idOf[spot]
    if ('zone' in job) roles.set(id, zone(job.zone))
    else if (job.man === 'rest') rest.push({ id, extra: job.extra })
    else {
      const target = (job.side === 'strong' ? strongSide : weakSide)[job.man - 1]
      if (target == null) free.push({ id, extra: restExtra ?? 'robber' })
      else roles.set(id, manOn(id, target))
    }
  }
  if (man) {
    const left = [...free, ...rest]
    const targets = [strongSide[2], weakSide[2], rbIndex].filter((i): i is number => i != null)
    for (const target of targets) {
      const next = left.shift()
      if (next == null) break
      // A man defender whose back stays in to block sits in the hole instead.
      roles.set(next.id, target === rbIndex && backIn ? hole : manOn(next.id, target))
    }
    let robbed = false
    for (const { id, extra } of left) {
      if (extra === 'rush') blitzers.push(id)
      else if (!robbed && blitzing) {
        blitzers.push(id)
        robbed = true
      } else roles.set(id, hole)
    }
  } else if (blitzing && rule.blitzer != null) {
    blitzers.push(idOf[spec.blitzStrong ? rule.blitzer.strong : rule.blitzer.weak])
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
    start: atMost(start.get(d.id) as Pt, deepest),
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
          // Nobody plays deeper than the end line.
          if (here.d > deepest) here.d = deepest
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
      const cushion = Math.max(0, role.cushion - CLOSE * t)
      const d = Math.max(lagged.d, now.d + cushion)
      if (role.press !== true) return { x: lagged.x + inside, d }
      // A pressed corner runs with the receiver's hips turned upfield. When the receiver
      // stops and comes back to the ball, the corner sees it a beat late and needs a moment
      // to plant, so he is still a step past the break while the receiver comes back.
      const seen = Math.max(0, t - role.lag)
      let peak = lagged.d
      for (let back = PRESS_STEP; back <= PRESS_PLANT; back += PRESS_STEP) {
        peak = Math.max(peak, at(role.target, Math.max(0, seen - back)).d)
      }
      if (peak - lagged.d < PRESS_BREAK) return { x: lagged.x + inside, d }
      return { x: lagged.x + inside, d: Math.max(d, peak + PRESS_OVERRUN) }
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
        if (r.d < 12 || Math.abs(r.x - land.x) > role.radius + 2) return
        if (r.d > bestScore) {
          bestScore = r.d
          best = r
        }
      } else {
        if (r.d > land.d + 7 || r.d < -2) return
        const gap = dist(r, land)
        if (gap > role.radius + 4) return
        // A flat defender takes the shallowest threat; a hook defender the nearest.
        const score = role.squeeze ? -r.d - gap * 0.1 : -gap
        if (score > bestScore) {
          bestScore = score
          best = r
        }
      }
      void runner
    })
    if (best == null) return land
    const r: Pt = best
    const lateral = Math.max(-role.radius, Math.min(role.radius, r.x - land.x))
    // Deep defenders stay on top of a vertical in their zone and work toward it.
    if (role.deep) return { x: land.x + lateral * role.width, d: Math.max(land.d - 1, r.d + 3) }
    // Flat defenders squeeze down on the route in front of them; hook and curl defenders
    // keep their depth and wall it off, so the window in front of them stays open.
    if (role.squeeze)
      return { x: land.x + lateral, d: Math.min(land.d + 3, Math.max(2, r.d - 1.2)) }
    return { x: land.x + lateral, d: Math.max(land.d - 2, Math.min(land.d + 3, r.d + 2.5)) }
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

/** The spot, no deeper than d. */
function atMost(p: Pt, d: number): Pt {
  return p.d > d ? { x: p.x, d } : p
}

const blockingBack = new WeakMap<Snap, (t: number) => Pt>()

/**
 * The snap as the line calls it, with no protection to pick. When a rusher walks up where
 * everyone can see him, the line slides to him; a blitz that never shows comes as a
 * surprise, and the hot throw is the answer. The back always stays in the pattern, so the
 * checkdown is there.
 */
export function lineSnap(spec: SnapSpec): Snap {
  const left = buildSnap(spec, 'left')
  if (!(spec.blitz && spec.tell) || left.freeRushers === 0) return left
  const right = buildSnap(spec, 'right')
  return right.freeRushers < left.freeRushers ? right : left
}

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
  /**
   * How far along the flight the defender got a hand on it, 0 to 1. A low bullet can be
   * picked or tipped on the way; anything else is played at the catch spot. Left out means 1.
   */
  cut?: number
}

const BULLET = { base: 0.05, speed: 24, peak: 1.2 }
const TOUCH = { base: 0.15, speed: 19, peak: 6 }

export function ballHeight(type: ThrowType, u: number): number {
  const peak = type === 'bullet' ? BULLET.peak : TOUCH.peak
  return 2 + 4 * peak * u * (1 - u)
}

/** Lead the receiver: where the receiver will be when the ball gets there. */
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

/** Where defender k is once the ball is in the air: after a beat, the defender breaks on the catch spot. */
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
 * negative means the defender is there first. The man defender on the target keeps trailing.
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

/** The defender is between the QB and the catch spot, so the defender can catch it, not just knock it down. */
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
  const role = (snap.defense[k] as Defender).role
  if (role.kind === 'man') return REACT_MAN
  return role.kind === 'zone' && role.deep ? REACT_DEEP : REACT
}

export function resolveThrow(snap: Snap, target: number, type: ThrowType, t0: number): Outcome {
  const flight = planFlight(snap, target, type, t0)
  const cover = snap.defense
    .map((d, k) => ({ d, k }))
    .filter(({ d }) => d.role.kind !== 'rush')
    .map(({ k }) => k)

  // A bullet stays low, so a defender sitting in its path can get a hand on it.
  if (type === 'bullet') {
    let tipped: { by: number; cut: number } | null = null
    for (let u = 0.15; u <= 0.86; u += 0.05) {
      const ball = lerp(flight.from, flight.to, u)
      if (dist(ball, flight.to) < 3) break
      for (const k of cover) {
        if (room(snap, k, flight) < 2) continue
        const gap = dist(reactAt(snap, k, flight, t0 + u * flight.T), ball)
        if (gap < 0.8) return { result: 'pick', yards: 0, flight, by: k, cut: u }
        if (gap < 1.3 && tipped == null) tipped = { by: k, cut: u }
      }
    }
    if (tipped != null) {
      return { result: 'tipped', yards: 0, flight, by: tipped.by, cut: tipped.cut }
    }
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
  // Deep balls need more room: the defender has time to find it, and a long ball is
  // harder to place. Past MAX_AIR it is out of reach.
  if (air > MAX_AIR) return { result: 'breakup', yards: 0, flight, by: closest }
  const needed =
    type === 'bullet' ? 0.6 + Math.max(0, air - 24) * 0.1 : 0.6 + Math.max(0, air - 25) * 0.04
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

/** The longest throw the game allows, in yards of air. */
const MAX_AIR = 50

export const SACK_YARDS = -7

export function sackOutcome(): Outcome {
  return { result: 'sack', yards: SACK_YARDS, flight: null, by: null }
}

export function awayOutcome(): Outcome {
  return { result: 'away', yards: 0, flight: null, by: null }
}
