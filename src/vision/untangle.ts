/**
 * Undo identity swaps between two players who pass close to each other. When two receivers
 * cross, the tracker can hand each one's dot to the other: both paths then meet at a point and
 * turn back the way the other came, which no real cut does.
 *
 * At every close pass (under `near` yards) the two players' headings going in predict where
 * each should be a moment later. If swapping the rest of the two paths fits those predictions
 * clearly better than leaving them, the rest is swapped. Linemen, who are held to their spots,
 * are left alone. The input is not changed. Pure.
 */
import type { IdentityTrack, TrackResult } from './track'

export interface UntangleOptions {
  /** Yards apart that counts as a close pass. Default 1.5. */
  near?: number
  /** Frames looked back and ahead for the headings. Default 3. */
  span?: number
}

export interface Swap {
  a: string
  b: string
  /** Seconds after the snap the swap starts. */
  t: number
}

const dist = (p: { x: number; y: number }, q: { x: number; y: number }) =>
  Math.hypot(p.x - q.x, p.y - q.y)

function swapTails(a: IdentityTrack, b: IdentityTrack, from: number): void {
  const ta = a.points.slice(from)
  const tb = b.points.slice(from)
  a.points = [...a.points.slice(0, from), ...tb]
  b.points = [...b.points.slice(0, from), ...ta]
  // Lost stretches after the swap go with their points.
  const t = a.points[from]?.t ?? Infinity
  const la = a.lost.filter((s) => s.from >= t)
  const lb = b.lost.filter((s) => s.from >= t)
  a.lost = [...a.lost.filter((s) => s.from < t), ...lb]
  b.lost = [...b.lost.filter((s) => s.from < t), ...la]
}

/** One pass over a pair: the first close pass a swap fixes, or null. */
function firstSwap(a: IdentityTrack, b: IdentityTrack, near: number, span: number): number | null {
  const n = Math.min(a.points.length, b.points.length)
  let i = span
  while (i < n - span) {
    if (dist(a.points[i]!, b.points[i]!) >= near) {
      i++
      continue
    }
    // The close pass runs from i to j.
    let j = i
    while (j + 1 < n && dist(a.points[j + 1]!, b.points[j + 1]!) < near) j++
    const before = i - span
    const after = Math.min(n - 1, j + span)
    if (after <= j) break
    const predict = (t: IdentityTrack) => {
      const p0 = t.points[before]!
      const p1 = t.points[i]!
      const dt = p1.t - p0.t || 1
      const k = (t.points[after]!.t - p1.t) / dt
      return { x: p1.x + (p1.x - p0.x) * k, y: p1.y + (p1.y - p0.y) * k }
    }
    const pa = predict(a)
    const pb = predict(b)
    const keep = dist(pa, a.points[after]!) + dist(pb, b.points[after]!)
    const swap = dist(pa, b.points[after]!) + dist(pb, a.points[after]!)
    if (swap < keep * 0.6 && keep - swap > 1.5) return Math.round((i + j) / 2) + 1
    i = j + 1
  }
  return null
}

export function untangle(
  tracks: TrackResult,
  opts: UntangleOptions = {},
): { tracks: TrackResult; swaps: Swap[] } {
  const near = opts.near ?? 1.5
  const span = opts.span ?? 3
  const players = tracks.players.map((p) => ({ ...p, points: [...p.points], lost: [...p.lost] }))
  const free = players.filter((p) => p.mode !== 'template')
  const swaps: Swap[] = []
  for (let pass = 0; pass < 3; pass++) {
    let changed = false
    for (let x = 0; x < free.length; x++)
      for (let y = x + 1; y < free.length; y++) {
        const a = free[x]!
        const b = free[y]!
        if (a.team !== b.team) continue
        const at = firstSwap(a, b, near, span)
        if (at == null) continue
        swapTails(a, b, at)
        swaps.push({ a: a.id, b: b.id, t: (a.points[at]?.t ?? 0) - tracks.t0 })
        changed = true
      }
    if (!changed) break
  }
  return { tracks: { ...tracks, players }, swaps }
}
