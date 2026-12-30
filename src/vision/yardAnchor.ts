/**
 * Which yard line is which. The field fit reads yard lines and hashes but not the paint's
 * numbers, so it is right only up to a whole number of 5-yard steps (it calls the leftmost line
 * it found the 35). This reads the two things on the field that say where the yard lines are:
 *
 * - The goal line: hash marks come every yard between the goal lines and stop at them, so a
 *   yard line with ticks on one side and none on the other (over grass that is in view) is a
 *   goal line. Field x 10 on the left of the picture, 110 on the right.
 * - The numbers: 10 to 50, two digits either side of their yard line, with an arrow on the side
 *   of the nearer goal line. The tens digit is read from its shape (1 to 5 only) and the units
 *   digit must look like a 0, so a logo or a shadow is not taken for a number.
 *
 * Everything works in field yards through a `Sample` that says whether a field point is paint,
 * so the rules can be tested on a drawn field. Each reading votes for a shift of the fit; a
 * shift is used only when the votes agree.
 */

/** Whether a field point (yards, as the current fit labels them) is paint: -1 when out of view. */
export type Sample = (x: number, y: number) => -1 | 0 | 1

/** Field width, sideline to sideline. */
const WIDTH = 160 / 3

export interface GoalLine {
  /** The yard line the fit calls it. */
  line: number
  /** The end zone's side of the picture. */
  endZone: 'left' | 'right'
}

export interface NumberRead {
  /** The yard line the fit calls it. */
  line: number
  /** 10 to 50. */
  value: number
  /** The arrow's side: the nearer goal line. Null at the 50 or when it wasn't seen. */
  arrow: 'left' | 'right' | null
  side: 'near' | 'far'
}

export interface YardRead {
  /** Yards to add to every field x of the fit. */
  shift: number
  from: 'goal line' | 'numbers'
  /** For the notes, e.g. "the left goal line and the 10 and 20". */
  detail: string
}

const range = (a: number, b: number, step: number) => {
  const out: number[] = []
  for (let v = a; v <= b + 1e-9; v += step) out.push(v)
  return out
}

/**
 * Hash ticks in one 5-yard gap of a hash row: the share of its four in-between yards with a
 * short mark and clear grass half a yard either side. Null with fewer than three in view.
 */
export function tickShare(sample: Sample, x0: number, y: number): number | null {
  let seen = 0
  let hits = 0
  for (let k = 1; k <= 4; k++) {
    const u = x0 + k
    let view = true
    // A tick runs about two thirds of a yard along the row's normal: paint on most rows.
    let rows = 0
    for (const dy of range(-0.45, 0.45, 0.15)) {
      let hit = false
      for (const dx of range(-0.25, 0.25, 0.05)) {
        const v = sample(u + dx, y + dy)
        if (v < 0) view = false
        else if (v === 1) hit = true
      }
      if (hit) rows++
    }
    if (!view) continue
    const mark = rows >= 3
    let clear = true
    for (const h of [-0.5, 0.5])
      for (const dx of range(-0.1, 0.1, 0.05))
        for (const dy of [-0.2, 0, 0.2]) if (sample(u + h + dx, y + dy) === 1) clear = false
    seen++
    if (mark && clear) hits++
  }
  return seen >= 3 ? hits / seen : null
}

/**
 * A goal line among the yard lines found: ticks on both hash rows' field side of it, none on
 * the other side, which is in view. The outermost such line wins.
 */
export function findGoalLine(
  sample: Sample,
  lines: readonly number[],
  hashY: readonly [number, number],
): GoalLine | null {
  const gap = (x0: number) => hashY.map((y) => tickShare(sample, x0, y))
  const score = (x0s: number[]) => {
    const vals = x0s.flatMap(gap).filter((v): v is number => v != null)
    return vals.length ? vals : null
  }
  const sorted = [...lines].sort((a, b) => a - b)
  const found: GoalLine[] = []
  for (const L of sorted) {
    for (const endZone of ['left', 'right'] as const) {
      const dir = endZone === 'left' ? 1 : -1
      // The gap right inside the line must have ticks: a line drawn in an end zone has none.
      const inside = score([dir === 1 ? L : L - 5])
      const outside = score([dir === 1 ? L - 5 : L, dir === 1 ? L - 10 : L + 5])
      if (!inside || !outside) continue
      const inBest = Math.max(...inside)
      if (inBest >= 0.6 && Math.max(...outside) <= 0.15) found.push({ line: L, endZone })
    }
  }
  const left = found.filter((g) => g.endZone === 'left').sort((a, b) => a.line - b.line)[0]
  const right = found.filter((g) => g.endZone === 'right').sort((a, b) => b.line - a.line)[0]
  // Both ends at once means the camera sees a whole field: they must be 100 yards apart.
  if (left && right) return right.line - left.line === 100 ? left : null
  return left ?? right ?? null
}

/** Ink share of a glyph's cell box: u across (0 left, 1 right), v up (0 bottom, 1 top). */
type Glyph = (u0: number, u1: number, v0: number, v1: number) => number

function glyphAt(
  sample: Sample,
  box: { x0: number; x1: number; y0: number; y1: number },
  flip: boolean,
): Glyph {
  return (u0, u1, v0, v1) => {
    let ink = 0
    let n = 0
    for (let u = u0; u <= u1 + 1e-9; u += 0.04)
      for (let v = v0; v <= v1 + 1e-9; v += 0.04) {
        const uu = flip ? 1 - u : u
        const vv = flip ? 1 - v : v
        const x = box.x0 + uu * (box.x1 - box.x0)
        const y = box.y0 + vv * (box.y1 - box.y0)
        const s = sample(x, y)
        if (s < 0) continue
        n++
        if (s === 1) ink++
      }
    return n ? ink / n : 0
  }
}

/**
 * The ink of the glyph next to the line: columns with ink, split where at least a tenth of a
 * yard is bare, and the group nearest the line kept (the arrow sits further out). The box is
 * then shrunk to it, so fonts of other widths line up with the templates.
 */
function inkBox(
  sample: Sample,
  box: { x0: number; x1: number; y0: number; y1: number },
  nearLine: 'x0' | 'x1',
): { x0: number; x1: number; y0: number; y1: number } | null {
  const xs = range(box.x0, box.x1, 0.05)
  const inked = xs.map((x) => {
    let ink = 0
    for (const y of range(box.y0, box.y1, 0.05)) if (sample(x, y) === 1) ink++
    return ink >= 2
  })
  const groups: { a: number; b: number }[] = []
  let cur: { a: number; b: number } | null = null
  let empties = 0
  xs.forEach((x, i) => {
    if (inked[i]) {
      if (cur && empties < 2) cur.b = x
      else {
        cur = { a: x, b: x }
        groups.push(cur)
      }
      empties = 0
    } else empties++
  })
  const kept = groups.filter((g) => g.b - g.a >= 0.1)
  if (!kept.length) return null
  const g = nearLine === 'x1' ? kept[kept.length - 1]! : kept[0]!
  return { x0: g.a, x1: g.b, y0: box.y0, y1: box.y1 }
}

/**
 * The digit 1 to 5 a glyph shows, or null when it is none of them clearly. Block and college
 * fonts differ in their curves but agree on which side the strokes are just above and just
 * below the middle bar: 2 right then left, 3 right then right, 5 left then right, and 4 has
 * both sides above with no bar on top. A 1 is a bar much narrower than it is tall.
 */
export function readDigit(g: Glyph, aspect: number): number | null {
  if (aspect < 0.4) return 1
  // Which side has the stroke: one side clearly, both, or unclear.
  const side = (v0: number, v1: number) => {
    const l = g(0, 0.3, v0, v1)
    const r = g(0.7, 1, v0, v1)
    if (l >= 0.3 && r >= 0.3) return 'both'
    if (r >= 0.5 && l <= 0.2) return 'right'
    if (l >= 0.5 && r <= 0.2) return 'left'
    return null
  }
  const above = side(0.62, 0.7)
  const below = side(0.3, 0.38)
  const top = g(0.35, 0.65, 0.88, 1)
  if (above === 'both' && below === 'right' && top <= 0.1) return 4
  if (above === 'right' && below === 'left') return 2
  if (above === 'right' && below === 'right') return 3
  if (above === 'left' && below === 'right') return 5
  return null
}

/** A 0: ink down both sides of its middle, none in the centre. */
function looksLikeZero(g: Glyph): boolean {
  return (
    g(0, 0.25, 0.3, 0.7) >= 0.35 && g(0.75, 1, 0.3, 0.7) >= 0.35 && g(0.4, 0.6, 0.35, 0.65) <= 0.1
  )
}

/** The number painted at a yard line on one side of the field, if there is one. */
export function readNumber(sample: Sample, line: number, side: 'near' | 'far'): NumberRead | null {
  // The rows the digits fill: numbers sit 4 to 13 yards in from a sideline.
  const ys = side === 'near' ? range(4, 13, 0.1) : range(WIDTH - 13, WIDTH - 4, 0.1)
  const cell = (a: number, b: number, y: number) => {
    let ink = 0
    let n = 0
    for (const x of range(a, b, 0.1)) {
      const s = sample(x, y)
      if (s < 0) continue
      n++
      if (s === 1) ink++
    }
    return n >= 8 ? ink / n : -1
  }
  const rows = ys.map((y) => {
    const l = cell(line - 2.4, line - 0.3, y)
    const r = cell(line + 0.3, line + 2.4, y)
    return { y, both: l >= 0.12 && r >= 0.12, seen: l >= 0 && r >= 0 }
  })
  if (rows.filter((r) => r.seen).length < rows.length * 0.6) return null
  // The longest run of rows with ink on both sides of the line.
  let best: { y0: number; y1: number } | null = null
  let start: number | null = null
  rows.forEach((r, i) => {
    if (r.both && start == null) start = i
    if ((!r.both || i === rows.length - 1) && start != null) {
      const end = r.both ? i : i - 1
      const run = { y0: rows[start]!.y, y1: rows[end]!.y }
      if (!best || run.y1 - run.y0 > best.y1 - best.y0) best = run
      start = null
    }
  })
  if (!best) return null
  const band: { y0: number; y1: number } = best
  const height = band.y1 - band.y0
  if (height < 1.2 || height > 3) return null
  // Near side: read from the near sideline, tens digit left of the line. Far side: turned
  // half round, so the tens digit is right of the line and the glyph is upside down here.
  const tensBox =
    side === 'near' ? { x0: line - 3, x1: line - 0.25 } : { x0: line + 0.25, x1: line + 3 }
  const unitBox =
    side === 'near' ? { x0: line + 0.25, x1: line + 3 } : { x0: line - 3, x1: line - 0.25 }
  const flip = side === 'far'
  // Each box's edge on the line's side is the one to keep the glyph nearest to.
  const tens = inkBox(
    sample,
    { ...tensBox, y0: band.y0, y1: band.y1 },
    side === 'near' ? 'x1' : 'x0',
  )
  const unit = inkBox(
    sample,
    { ...unitBox, y0: band.y0, y1: band.y1 },
    side === 'near' ? 'x0' : 'x1',
  )
  if (!tens || !unit) return null
  if (!looksLikeZero(glyphAt(sample, unit, flip))) return null
  const digit = readDigit(glyphAt(sample, tens, flip), (tens.x1 - tens.x0) / height)
  if (digit == null) return null
  // The arrow: a small mark beyond the digits on the nearer goal line's side.
  const blob = (a: number, b: number) => {
    let ink = 0
    for (const x of range(a, b, 0.05))
      for (const y of range(band.y0 + height * 0.2, band.y1 - height * 0.2, 0.05))
        if (sample(x, y) === 1) ink++
    return ink
  }
  const outerL = (side === 'near' ? tens : unit).x0
  const outerR = (side === 'near' ? unit : tens).x1
  const left = blob(outerL - 1.2, outerL - 0.15)
  const right = blob(outerR + 0.15, outerR + 1.2)
  const arrow =
    digit === 5 ? null : left >= 6 && right < 3 ? 'left' : right >= 6 && left < 3 ? 'right' : null
  return { line, value: digit * 10, arrow, side }
}

/** Where a number's yard line is on the field: 10 + n from the left goal line, or 110 − n. */
function numberX(n: NumberRead): number[] {
  if (n.value === 50) return [60]
  if (n.arrow === 'left') return [10 + n.value]
  if (n.arrow === 'right') return [110 - n.value]
  return [10 + n.value, 110 - n.value]
}

/**
 * The shift that puts the fit's yard lines where the paint says they are, or null when nothing
 * readable is in view or the readings disagree.
 */
export function readYards(
  sample: Sample,
  lines: readonly number[],
  hashY: readonly [number, number],
): YardRead | null {
  const votes = new Map<number, number>()
  const vote = (shift: number, w: number) => votes.set(shift, (votes.get(shift) ?? 0) + w)
  const goal = findGoalLine(sample, lines, hashY)
  if (goal) vote((goal.endZone === 'left' ? 10 : 110) - goal.line, 3)
  const numbers: NumberRead[] = []
  for (const L of lines)
    for (const side of ['near', 'far'] as const) {
      const n = readNumber(sample, L, side)
      if (n) numbers.push(n)
    }
  for (const n of numbers) {
    const xs = numberX(n)
    for (const x of xs) vote(x - n.line, xs.length === 1 ? 2 : 0.75)
  }
  const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1])
  const [top, second] = ranked
  if (!top || top[1] < 2 || (second && top[1] - second[1] < 1)) return null
  const shift = top[0]
  const agreeing = numbers.filter((n) => numberX(n).some((x) => x - n.line === shift))
  const goalAgrees = goal != null && (goal.endZone === 'left' ? 10 : 110) - goal.line === shift
  const names = [...new Set(agreeing.map((n) => n.value))].sort((a, b) => a - b)
  const parts = [
    ...(goalAgrees ? [`the ${goal!.endZone} goal line`] : []),
    ...(names.length ? [`the painted ${names.join(', ')}`] : []),
  ]
  return {
    shift,
    from: goalAgrees ? 'goal line' : 'numbers',
    detail: parts.join(' and '),
  }
}

/**
 * The shift that carries the last play's yard lines over to this fit, when the camera is where
 * it was: every point of the picture lands the same whole number of 5-yard steps apart in the
 * two fits. Null when the camera has moved.
 */
export function carryYards(
  fit: (p: { x: number; y: number }) => { x: number; y: number },
  last: (p: { x: number; y: number }) => { x: number; y: number },
  points: readonly { x: number; y: number }[],
): number | null {
  const dx: number[] = []
  for (const p of points) {
    const a = fit(p)
    const b = last(p)
    if (Math.abs(a.y - b.y) > 1) return null
    dx.push(b.x - a.x)
  }
  if (dx.length < 4) return null
  const mean = dx.reduce((s, v) => s + v, 0) / dx.length
  const shift = Math.round(mean / 5) * 5
  return dx.every((v) => Math.abs(v - shift) <= 1) ? shift : null
}

/** The line of scrimmage as a play file counts it: 0 to 100 from the offense's own goal line. */
export function yardLineOf(spot: { losX: number; direction: 1 | -1 }): number {
  const fromOwnEnd = spot.direction === 1 ? spot.losX : 120 - spot.losX
  return Math.round(Math.min(100, Math.max(0, fromOwnEnd - 10)))
}

/**
 * A Hudl breakdown's YARD LN as the offense's 0 to 100. Hudl counts from the coach's team:
 * negative in their own half, positive in the other team's. Null without a side of the ball.
 */
export function breakdownYardLine(
  value: number | null | undefined,
  side: 'offense' | 'defense' | 'special' | 'kick' | null | undefined,
): number | null {
  if (value == null || (side !== 'offense' && side !== 'defense')) return null
  const ours = value === 50 || value === -50 ? 50 : value < 0 ? -value : 100 - value
  return side === 'offense' ? ours : 100 - ours
}

/** "Own 35", "Opp 12" or "50". */
export function yardLineLabel(line: number): string {
  const n = Math.round(line)
  if (n === 50) return '50'
  return n < 50 ? `Own ${n}` : `Opp ${100 - n}`
}
