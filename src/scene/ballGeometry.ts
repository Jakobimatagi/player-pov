import { BufferGeometry, Float32BufferAttribute } from 'three'

const HALF_LENGTH = 0.235
const HALF_WIDTH = 0.128
const AROUND = 12
/** Stations nose to nose. A white stripe sits near each end. */
const STATIONS = [-1, -0.86, -0.7, -0.6, -0.36, 0, 0.36, 0.6, 0.7, 0.86, 1]

/**
 * A football along +X: pointed ends, two white stripes and laces on top. The vertex colour
 * carries the light, and is white on the stripes, so the theme's ball colour does the rest.
 */
export function buildBallGeometry(): BufferGeometry {
  const positions: number[] = []
  const colors: number[] = []
  const at = (station: number, s: number, lift = 1): [number, number, number] => {
    const r = HALF_WIDTH * (1 - station * station) ** 0.72 * lift
    const a = (s / AROUND) * Math.PI * 2
    return [station * HALF_LENGTH, Math.cos(a) * r, Math.sin(a) * r]
  }
  const push = (p: readonly number[], shade: number) => {
    positions.push(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0)
    colors.push(shade, shade, shade)
  }
  const light = (p: readonly number[]) => 0.62 + 0.3 * ((p[1] ?? 0) / HALF_WIDTH + 0.4)
  for (let k = 1; k < STATIONS.length; k += 1) {
    const x0 = STATIONS[k - 1] ?? 0
    const x1 = STATIONS[k] ?? 0
    const stripe = Math.abs(x0 + x1) / 2 > 0.62 && Math.abs(x0 + x1) / 2 < 0.68
    for (let s = 0; s < AROUND; s += 1) {
      const [a, b, c, d] = [at(x0, s), at(x1, s), at(x1, s + 1), at(x0, s + 1)]
      const quad = k === 1 ? [a, b, c] : k === STATIONS.length - 1 ? [a, b, d] : [a, b, c, a, c, d]
      for (const p of quad) push(p, light(p) * (stripe ? 2.1 : 1))
    }
  }
  // Laces: one bar along the top.
  const lace = [-0.3, 0.3].map((x) => [at(x, -0.35, 1.04), at(x, 0.35, 1.04)] as const)
  const [l0, l1] = lace
  if (l0 != null && l1 != null) {
    for (const p of [l0[0], l1[0], l1[1], l0[0], l1[1], l0[1]]) push(p, 2.2)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  return geometry
}
