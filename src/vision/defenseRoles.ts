/**
 * Name each defender from where he lines up against the offense, not from depth alone: a corner
 * pressed on a wide receiver stands on the line too, but far outside the box.
 *
 * The box runs from the outermost offensive lineman or tight end on each side, a yard and a
 * half wider. Then, ball-relative yards (dx past the line, dy across):
 * - Corners: on each side, the widest defender within 10 yards of the line who stands at least
 *   4 yards outside the box. A second one that wide on a side, nearer the line, is a nickel and
 *   counts with the linebackers.
 * - Front: on the line (dx under 2.5) and no more than 4 yards outside the box. Inside the
 *   tackles a tackle, outside them an end; one lone tackle head up on the center is a nose.
 * - Linebackers: everyone else under 7.5 yards deep, a nickel out wide included.
 * - Safeties: everyone deeper.
 *
 * Levels group them for the chart's layers: the front (the line), the second level
 * (linebackers) and the secondary (corners and safeties). Pure.
 */
import type { Position } from '../play/types'

export type DefenseLevel = 'front' | 'second' | 'secondary'

export interface Align {
  id: string
  /** Yards past the line of scrimmage, toward the defense. */
  dx: number
  /** Yards across, + toward the offense's left. */
  dy: number
}

export interface DefenseRole {
  position: Position
  level: DefenseLevel
}

export const LEVEL_OF: Record<Position, DefenseLevel | null> = {
  DT: 'front',
  DE: 'front',
  NT: 'front',
  LB: 'second',
  CB: 'secondary',
  S: 'secondary',
  QB: null,
  RB: null,
  FB: null,
  WR: null,
  TE: null,
  LT: null,
  LG: null,
  C: null,
  RG: null,
  RT: null,
}

/**
 * `inside` is the offense's line and tight ends (ball-relative dy), `tackles` the two
 * outermost linemen. Without them the box is 5 yards each way of the ball.
 */
export function defenseRoles(
  defense: readonly Align[],
  inside: readonly number[],
  tackles?: { left: number; right: number },
): Map<string, DefenseRole> {
  const left = inside.length ? Math.max(...inside) + 1.5 : 5
  const right = inside.length ? Math.min(...inside) - 1.5 : -5
  const tackleL = tackles?.left ?? (inside.length ? Math.max(...inside) : 3.5)
  const tackleR = tackles?.right ?? (inside.length ? Math.min(...inside) : -3.5)
  const outside = (a: Align) => (a.dy > left ? a.dy - left : a.dy < right ? right - a.dy : 0)
  const out = new Map<string, DefenseRole>()

  // Corners: the widest well outside the box on each side, within 10 yards.
  for (const sideOf of [(a: Align) => a.dy > 0, (a: Align) => a.dy <= 0]) {
    const wide = defense
      .filter((a) => sideOf(a) && a.dx < 10 && outside(a) >= 4)
      .sort((a, b) => Math.abs(b.dy) - Math.abs(a.dy))
    const corner = wide[0]
    if (corner) out.set(corner.id, { position: 'CB', level: 'secondary' })
  }

  const front: Align[] = []
  for (const a of defense) {
    if (out.has(a.id)) continue
    if (a.dx < 2.5 && outside(a) <= 4) {
      front.push(a)
      continue
    }
    out.set(
      a.id,
      a.dx < 7.5 ? { position: 'LB', level: 'second' } : { position: 'S', level: 'secondary' },
    )
  }
  const between = (a: Align) => a.dy <= tackleL + 0.6 && a.dy >= tackleR - 0.6
  const tackleCount = front.filter(between).length
  for (const a of front) {
    const position: Position = between(a)
      ? tackleCount === 1 && Math.abs(a.dy) < 1
        ? 'NT'
        : 'DT'
      : 'DE'
    out.set(a.id, { position, level: 'front' })
  }
  return out
}
