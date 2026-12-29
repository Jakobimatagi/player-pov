import { BufferGeometry, Float32BufferAttribute } from 'three'

export type Vec3 = readonly [number, number, number]

/** One cross-section of a loft: `c + cos(a) * u + sin(a) * v`. */
export interface Ring {
  c: Vec3
  u: Vec3
  v: Vec3
  /** Above 1 squares the ring off, like a chest. 1 is an ellipse. */
  square?: number
  /** 1 is open to the sky. Lower is tucked under something and darker. */
  shade?: number
}

export interface LoftOptions {
  segments: number
  bone: number
  /** What the quad ending at ring `r`, segment `s` is made of. */
  part: number | ((r: number, s: number) => number)
  /** Leaves a quad out, such as a helmet's face opening. */
  skip?: (r: number, s: number) => boolean
  capStart?: boolean
  capEnd?: boolean
}

/** Flat ring: x-z plane, centered on (x, y, z). */
export function flatRing(
  x: number,
  y: number,
  z: number,
  rx: number,
  rz: number,
  square = 1,
  shade = 1,
): Ring {
  return { c: [x, y, z], u: [rx, 0, 0], v: [0, 0, rz], square, shade }
}

export function ringPoint(ring: Ring, angle: number): [number, number, number] {
  const power = 1 / (ring.square ?? 1)
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const cu = Math.sign(c) * Math.abs(c) ** power
  const sv = Math.sign(s) * Math.abs(s) ** power
  return [
    ring.c[0] + ring.u[0] * cu + ring.v[0] * sv,
    ring.c[1] + ring.u[1] * cu + ring.v[1] * sv,
    ring.c[2] + ring.u[2] * cu + ring.v[2] * sv,
  ]
}

const cross = (a: Vec3, b: Vec3): [number, number, number] => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const minus = (a: Vec3, b: Vec3): [number, number, number] => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
]
const unit = (a: Vec3): [number, number, number] => {
  const len = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / len, a[1] / len, a[2] / len]
}

/**
 * Smooth-shaded lofts and tubes in one indexed mesh. `aInfo` holds bone, part and shade. The
 * part is read per triangle from its last vertex, so two parts meet on a hard edge.
 */
export class MeshBuilder {
  private positions: number[] = []
  private normals: number[] = []
  private info: number[] = []
  private index: number[] = []

  private vertex(p: Vec3, n: Vec3, bone: number, part: number, shade: number): number {
    this.positions.push(p[0], p[1], p[2])
    this.normals.push(n[0], n[1], n[2])
    this.info.push(bone, part, shade)
    return this.positions.length / 3 - 1
  }

  loft(rings: readonly Ring[], options: LoftOptions): void {
    const { segments, bone, skip } = options
    const partAt = (r: number, s: number) =>
      typeof options.part === 'number' ? options.part : options.part(r, s)
    const points = rings.map((ring) =>
      Array.from({ length: segments }, (_, s) => ringPoint(ring, (s / segments) * Math.PI * 2)),
    )
    const at = (r: number, s: number): Vec3 =>
      points[r]?.[((s % segments) + segments) % segments] ?? [0, 0, 0]
    // Outward is away from the ring centres. One sign for the loft keeps the winding consistent.
    let flip = 1
    for (let r = 1; r < rings.length; r += 1) {
      const mid = rings[r]?.c ?? [0, 0, 0]
      const n = cross(minus(at(r, 1), at(r, 0)), minus(at(r, 0), at(r - 1, 0)))
      const out = minus(at(r, 0), mid)
      const dot = n[0] * out[0] + n[1] * out[1] + n[2] * out[2]
      if (Math.abs(dot) > 1e-9) {
        flip = dot > 0 ? 1 : -1
        break
      }
    }
    const normalAt = (r: number, s: number): [number, number, number] => {
      const last = rings.length - 1
      const around = minus(at(r, s + 1), at(r, s - 1))
      const along = minus(at(Math.min(last, r + 1), s), at(Math.max(0, r - 1), s))
      let n = cross(around, along)
      if (Math.hypot(n[0], n[1], n[2]) < 1e-9) {
        // A closed tip has no ring to follow, so it points along the loft.
        const a = rings[r]?.c ?? [0, 0, 0]
        const b = rings[r === 0 ? 1 : r - 1]?.c ?? [0, 0, 0]
        return unit(minus(a, b))
      }
      n = [n[0] * flip, n[1] * flip, n[2] * flip]
      return unit(n)
    }
    const ids = rings.map((ring, r) =>
      Array.from({ length: segments }, (_, s) =>
        this.vertex(at(r, s), normalAt(r, s), bone, partAt(r, s), ring.shade ?? 1),
      ),
    )
    const id = (r: number, s: number) => ids[r]?.[s % segments] ?? 0
    const push = (a: number, b: number, c: number, swap: boolean) => {
      if (this.isFlat(a, b, c)) return
      // The last vertex names the part, so a swap trades the first two.
      if (swap) this.index.push(b, a, c)
      else this.index.push(a, b, c)
    }
    for (let r = 1; r < rings.length; r += 1) {
      for (let s = 1; s <= segments; s += 1) {
        if (skip?.(r, s % segments) === true) continue
        push(id(r - 1, s - 1), id(r - 1, s), id(r, s), flip < 0)
        push(id(r, s - 1), id(r - 1, s - 1), id(r, s), flip < 0)
      }
    }
    const cap = (r: number, inner: number) => {
      const ring = rings[r]
      if (ring == null) return
      const n = unit(minus(ring.c, rings[inner]?.c ?? [0, 0, 0]))
      const base = Array.from({ length: segments }, (_, s) =>
        this.vertex(at(r, s), n, bone, partAt(r, s), ring.shade ?? 1),
      )
      const middle = this.vertex(ring.c, n, bone, partAt(r, 0), ring.shade ?? 1)
      for (let s = 0; s < segments; s += 1) {
        const a = base[s] ?? 0
        const b = base[(s + 1) % segments] ?? 0
        const f = cross(minus(at(r, s + 1), at(r, s)), minus(ring.c, at(r, s)))
        const up = f[0] * n[0] + f[1] * n[1] + f[2] * n[2] > 0
        push(up ? a : b, up ? b : a, middle, false)
      }
    }
    if (options.capStart === true) cap(0, 1)
    if (options.capEnd === true) cap(rings.length - 1, rings.length - 2)
  }

  /** A round bar along a path. Each point has its own radius. */
  tube(
    path: readonly { p: Vec3; r: number }[],
    options: { sides: number; bone: number; part: number; shade?: number },
  ): void {
    // The first ring picks a side; each later ring keeps it, so a bent bar never twists.
    let side: Vec3 | null = null
    const rings = path.map(({ p, r }, i): Ring => {
      const next = path[Math.min(path.length - 1, i + 1)]?.p ?? p
      const prev = path[Math.max(0, i - 1)]?.p ?? p
      const along = unit(minus(next, prev))
      const hint: Vec3 = side ?? (Math.abs(along[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])
      const off = hint[0] * along[0] + hint[1] * along[1] + hint[2] * along[2]
      side = unit([hint[0] - along[0] * off, hint[1] - along[1] * off, hint[2] - along[2] * off])
      const up = cross(side, along)
      return {
        c: p,
        u: [side[0] * r, side[1] * r, side[2] * r],
        v: [up[0] * r, up[1] * r, up[2] * r],
        shade: options.shade ?? 1,
      }
    })
    this.loft(rings, { segments: options.sides, bone: options.bone, part: options.part })
  }

  private isFlat(a: number, b: number, c: number): boolean {
    const p = (i: number): Vec3 => [
      this.positions[i * 3] ?? 0,
      this.positions[i * 3 + 1] ?? 0,
      this.positions[i * 3 + 2] ?? 0,
    ]
    const n = cross(minus(p(b), p(a)), minus(p(c), p(a)))
    return Math.hypot(n[0], n[1], n[2]) < 1e-9
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normals, 3))
    geometry.setAttribute('aInfo', new Float32BufferAttribute(this.info, 3))
    geometry.setIndex(this.index)
    return geometry
  }
}
