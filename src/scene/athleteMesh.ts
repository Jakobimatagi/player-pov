import type { BufferGeometry } from 'three'
import { flatRing, MeshBuilder, ringPoint, type Ring, type Vec3 } from './meshBuilder'

/** What moves together. The shader turns each bone about its joint (`athleteRig.ts`). */
export const BONE = {
  torso: 0,
  head: 1,
  hips: 2,
  thighL: 3,
  shinL: 4,
  footL: 5,
  thighR: 6,
  shinR: 7,
  footR: 8,
  armL: 9,
  foreL: 10,
  armR: 11,
  foreR: 12,
} as const

/** What a triangle is made of. The material holds one colour for each. */
export const PART = {
  jersey: 0,
  pants: 1,
  skin: 2,
  mask: 3,
  shell: 4,
  accent: 5,
  dark: 6,
} as const

/** Joints of the standing player, in yards. Feet at 0, +X forward, his left is -Z. */
export const JOINT = {
  waist: 0.98,
  neck: 1.56,
  hipY: 0.94,
  hipZ: 0.105,
  kneeY: 0.52,
  ankleY: 0.1,
  shoulderY: 1.45,
  shoulderZ: 0.335,
  elbowY: 1.16,
  wristY: 0.9,
} as const

export type Detail = 'full' | 'lite'

const TORSO: readonly Ring[] = [
  flatRing(-0.004, 0.925, 0, 0.142, 0.192, 1.25, 0.7),
  flatRing(-0.002, 1.02, 0, 0.14, 0.186, 1.3, 0.88),
  flatRing(0.012, 1.17, 0, 0.158, 0.212, 1.4, 0.94),
  flatRing(0.022, 1.33, 0, 0.185, 0.268, 1.5, 1),
  flatRing(0.012, 1.46, 0, 0.19, 0.31, 1.5, 1),
  flatRing(-0.005, 1.56, 0, 0.145, 0.22, 1.3, 1),
  flatRing(-0.005, 1.61, 0, 0.09, 0.105, 1, 0.55),
]

/** Jersey surface at a height: the numbers wrap onto it. `angle` 0 is the chest, PI the back. */
export function jerseyPoint(y: number, angle: number, lift = 0): Vec3 {
  let k = 1
  while (k < TORSO.length - 1 && (TORSO[k]?.c[1] ?? 0) < y) k += 1
  const a = TORSO[k - 1]
  const b = TORSO[k]
  if (a == null || b == null) return [0, y, 0]
  const u = Math.min(1, Math.max(0, (y - a.c[1]) / (b.c[1] - a.c[1])))
  const p = ringPoint(a, angle)
  const q = ringPoint(b, angle)
  const x = p[0] + (q[0] - p[0]) * u
  const z = p[2] + (q[2] - p[2]) * u
  const len = Math.hypot(x, z) || 1
  return [x + (x / len) * lift, y, z + (z / len) * lift]
}

/** Helmet and face were drawn a touch large; this sizes them about the neck. */
const HEAD_SCALE = 0.9

function headRing(ring: Ring): Ring {
  const k = HEAD_SCALE
  return {
    ...ring,
    c: headPoint(ring.c),
    u: [ring.u[0] * k, ring.u[1] * k, ring.u[2] * k],
    v: [ring.v[0] * k, ring.v[1] * k, ring.v[2] * k],
  }
}

function headPoint(p: Vec3): Vec3 {
  return [p[0] * HEAD_SCALE, 1.625 + (p[1] - 1.625) * HEAD_SCALE, p[2] * HEAD_SCALE]
}

function head(b: MeshBuilder, full: boolean): void {
  const segments = full ? 16 : 8
  b.loft(
    [flatRing(0, 1.52, 0, 0.07, 0.075, 1, 0.55), flatRing(0.015, 1.7, 0, 0.065, 0.07, 1, 0.5)],
    {
      segments: full ? 8 : 5,
      bone: BONE.head,
      part: PART.skin,
    },
  )
  // The face, set back in the helmet.
  b.loft(
    [
      flatRing(0.05, 1.67, 0, 0.0, 0.0, 1, 0.75),
      flatRing(0.05, 1.7, 0, 0.066, 0.055, 1, 0.8),
      flatRing(0.045, 1.79, 0, 0.09, 0.085, 1, 0.82),
      flatRing(0.04, 1.88, 0, 0.088, 0.09, 1, 0.62),
      flatRing(0.03, 1.95, 0, 0.05, 0.06, 1, 0.4),
    ].map(headRing),
    { segments: full ? 10 : 6, bone: BONE.head, part: PART.skin },
  )
  const shell: Ring[] = full
    ? [
        flatRing(-0.03, 1.665, 0, 0.115, 0.108, 1.1, 0.7),
        flatRing(-0.022, 1.72, 0, 0.15, 0.128, 1.1, 0.85),
        flatRing(-0.012, 1.79, 0, 0.168, 0.138, 1.05, 1),
        flatRing(-0.006, 1.865, 0, 0.176, 0.142, 1, 1),
        flatRing(-0.008, 1.935, 0, 0.164, 0.13, 1, 1),
        flatRing(-0.014, 1.99, 0, 0.128, 0.1, 1, 1),
        flatRing(-0.02, 2.022, 0, 0.07, 0.054, 1, 1),
        flatRing(-0.022, 2.032, 0, 0, 0, 1, 1),
      ]
    : [
        flatRing(-0.026, 1.68, 0, 0.125, 0.112, 1, 0.75),
        flatRing(-0.012, 1.79, 0, 0.168, 0.138, 1, 1),
        flatRing(-0.006, 1.87, 0, 0.176, 0.142, 1, 1),
        flatRing(-0.012, 1.98, 0, 0.13, 0.102, 1, 1),
        flatRing(-0.02, 2.032, 0, 0, 0, 1, 1),
      ]
  // The front quarter is open from the brow down.
  const brow = full ? 3 : 2
  const half = segments / 8
  const facing = (s: number) => {
    const mid = s - 0.5
    return Math.min(Math.abs(mid), Math.abs(segments - mid)) < half + 0.01
  }
  b.loft(shell.map(headRing), {
    segments,
    bone: BONE.head,
    // One stripe over the crown, front to back.
    part: (r, s) =>
      full && r > brow && (s === 0 || s === 1 || s === segments / 2 || s === segments / 2 + 1)
        ? PART.accent
        : PART.shell,
    skip: (r, s) => r <= brow && facing(s === 0 ? segments : s),
  })
  // Facemask: two bars ear to ear, one round the chin, two uprights.
  const sides = full ? 4 : 3
  const bar = (y: number, reach: number, width: number, drop: number, r: number) => {
    const steps = full ? 6 : 2
    const path = Array.from({ length: steps + 1 }, (_, i) => {
      const a = (i / steps - 0.5) * Math.PI
      return {
        p: headPoint([0.045 + Math.cos(a) * reach, y - Math.cos(a) * drop, Math.sin(a) * width]),
        r,
      }
    })
    b.tube(path, { sides, bone: BONE.head, part: PART.mask })
  }
  bar(1.795, 0.19, 0.138, 0.012, 0.0095)
  bar(1.735, 0.2, 0.132, 0.022, 0.0095)
  if (full) {
    for (const side of [-1, 1]) {
      const eye = (x: number, up: number, wide: number): Ring => ({
        c: headPoint([x, 1.835, side * 0.036]),
        u: [0, up, 0],
        v: [0, 0, wide],
        shade: 0.6,
      })
      b.loft([eye(0.1, 0.012, 0.018), eye(0.134, 0.01, 0.015), eye(0.137, 0, 0)], {
        segments: 6,
        bone: BONE.head,
        part: PART.dark,
      })
    }
    bar(1.69, 0.185, 0.115, 0.035, 0.0095)
    for (const z of [-0.036, 0.036]) {
      b.tube(
        [
          { p: headPoint([0.205, 1.858, z]), r: 0.0085 },
          { p: headPoint([0.234, 1.783, z]), r: 0.0085 },
          { p: headPoint([0.243, 1.713, z]), r: 0.0085 },
          { p: headPoint([0.226, 1.655, z]), r: 0.0085 },
        ],
        { sides, bone: BONE.head, part: PART.mask },
      )
    }
  }
}

function leg(b: MeshBuilder, side: -1 | 1, full: boolean): void {
  const z = JOINT.hipZ * side
  const segments = full ? 9 : 5
  const [thigh, shin, foot] =
    side < 0 ? [BONE.thighL, BONE.shinL, BONE.footL] : [BONE.thighR, BONE.shinR, BONE.footR]
  const outer = side < 0 ? [6, 7] : [2, 3]
  b.loft(
    [
      flatRing(-0.01, 0.985, z * 0.95, 0.125, 0.1, 1, 0.7),
      flatRing(-0.005, 0.88, z, 0.138, 0.114, 1, 0.82),
      flatRing(0.008, 0.72, z, 0.122, 0.104, 1, 0.95),
      flatRing(0.008, 0.57, z, 0.09, 0.08, 1, 1),
      flatRing(0.014, 0.5, z, 0.082, 0.073, 1, 0.9),
    ],
    {
      segments,
      bone: thigh,
      part: (_, s) => (full && outer.includes(s) ? PART.accent : PART.pants),
      capEnd: true,
    },
  )
  b.loft(
    [
      flatRing(0.012, 0.545, z, 0.076, 0.069, 1, 0.9),
      flatRing(0.006, 0.46, z, 0.077, 0.07, 1, 0.95),
      flatRing(-0.018, 0.35, z, 0.08, 0.071, 1, 1),
      flatRing(-0.004, 0.21, z, 0.054, 0.05, 1, 1),
      flatRing(0, 0.1, z, 0.044, 0.042, 1, 0.8),
    ],
    {
      segments,
      bone: shin,
      part: (r) => (r <= 1 ? PART.pants : r === 2 ? PART.skin : PART.accent),
      capStart: true,
    },
  )
  const sole = (x: number, y: number, up: number, wide: number, shade: number): Ring => ({
    c: [x, y, z],
    u: [0, up, 0],
    v: [0, 0, wide],
    square: 1.6,
    shade,
  })
  b.loft(
    [
      sole(-0.085, 0.045, 0.04, 0.034, 0.8),
      sole(-0.03, 0.062, 0.06, 0.044, 0.95),
      sole(0.08, 0.045, 0.043, 0.054, 1),
      sole(0.165, 0.032, 0.026, 0.042, 1),
    ],
    { segments: full ? 7 : 4, bone: foot, part: PART.dark, capStart: true, capEnd: true },
  )
}

function arm(b: MeshBuilder, side: -1 | 1, full: boolean): void {
  const z = JOINT.shoulderZ * side
  const segments = full ? 8 : 5
  const [upper, fore] = side < 0 ? [BONE.armL, BONE.foreL] : [BONE.armR, BONE.foreR]
  b.loft(
    [
      flatRing(0, 1.5, z, 0.05, 0.045, 1, 0.8),
      flatRing(0, 1.44, z + side * 0.012, 0.088, 0.078, 1, 0.95),
      flatRing(0, 1.32, z + side * 0.012, 0.082, 0.072, 1, 1),
      flatRing(0, 1.29, z + side * 0.008, 0.066, 0.06, 1, 0.65),
      flatRing(0, 1.16, z, 0.054, 0.05, 1, 1),
      flatRing(0, 1.13, z, 0.04, 0.038, 1, 0.9),
    ],
    {
      segments,
      bone: upper,
      part: (r) => (r === 2 && full ? PART.accent : r <= 2 ? PART.jersey : PART.skin),
      capEnd: true,
    },
  )
  b.loft(
    [
      flatRing(0, 1.19, z, 0.05, 0.047, 1, 0.9),
      flatRing(0, 1.09, z, 0.06, 0.054, 1, 1),
      flatRing(0, 0.97, z, 0.041, 0.037, 1, 1),
      flatRing(0, 0.925, z, 0.04, 0.034, 1, 1),
      flatRing(0.004, 0.86, z, 0.05, 0.028, 1, 1),
      flatRing(0.012, 0.79, z, 0.04, 0.026, 1, 0.95),
      flatRing(0.014, 0.76, z, 0, 0, 1, 0.9),
    ],
    {
      segments,
      bone: fore,
      part: (r) => (r <= 2 ? PART.skin : PART.accent),
      capStart: true,
    },
  )
  if (full) {
    // Thumb, on the inside of the hand.
    b.tube(
      [
        { p: [0.03, 0.9, z - side * 0.012], r: 0.015 },
        { p: [0.062, 0.862, z - side * 0.022], r: 0.014 },
        { p: [0.066, 0.825, z - side * 0.022], r: 0.008 },
      ],
      { sides: 5, bone: fore, part: PART.accent },
    )
  }
}

function pad(b: MeshBuilder, side: -1 | 1, full: boolean): void {
  const z = side * 0.305
  const y = 1.475
  const dome = full ? [0, 0.42, 0.78, 1] : [0, 0.6, 1]
  b.loft(
    dome.map((d) => {
      const r = Math.sqrt(Math.max(0, 1 - d * d))
      return flatRing(0, y + d * 0.105, z * (1 - d * 0.1), 0.155 * r, 0.142 * r, 1.05, 1)
    }),
    {
      segments: full ? 12 : 6,
      bone: BONE.torso,
      part: PART.jersey,
    },
  )
  b.loft([flatRing(0, 1.41, z, 0.128, 0.118, 1, 0.6), flatRing(0, y, z, 0.155, 0.142, 1.05, 0.9)], {
    segments: full ? 12 : 6,
    bone: BONE.torso,
    part: PART.jersey,
    capStart: true,
  })
}

/** One football player: helmet and facemask, shoulder pads, jersey, pants, socks, gloves. */
export function buildAthlete(detail: Detail): BufferGeometry {
  const full = detail === 'full'
  const b = new MeshBuilder()
  b.loft(TORSO, { segments: full ? 16 : 8, bone: BONE.torso, part: PART.jersey })
  b.loft(
    [
      flatRing(-0.01, 0.84, 0, 0.08, 0.1, 1.2, 0.6),
      flatRing(-0.02, 0.9, 0, 0.14, 0.19, 1.3, 0.8),
      flatRing(-0.01, 0.95, 0, 0.134, 0.182, 1.3, 0.9),
      flatRing(0, 0.99, 0, 0.122, 0.17, 1.3, 0.8),
    ],
    {
      segments: full ? 12 : 6,
      bone: BONE.hips,
      part: PART.pants,
      capStart: true,
    },
  )
  head(b, full)
  for (const side of [-1, 1] as const) {
    pad(b, side, full)
    leg(b, side, full)
    arm(b, side, full)
  }
  return b.build()
}

/** The POV player's own arms: sleeves, forearms and gloves with fingers. */
export function buildOwnArms(): BufferGeometry {
  const b = new MeshBuilder()
  for (const side of [-1, 1] as const) {
    const z = JOINT.shoulderZ * side
    const [upper, fore] = side < 0 ? [BONE.armL, BONE.foreL] : [BONE.armR, BONE.foreR]
    b.loft(
      [
        flatRing(0, 1.36, z, 0.082, 0.072, 1, 0.9),
        flatRing(0, 1.3, z, 0.08, 0.07, 1, 1),
        flatRing(0, 1.28, z, 0.056, 0.052, 1, 0.65),
        flatRing(0, 1.16, z, 0.046, 0.044, 1, 1),
      ],
      { segments: 14, bone: upper, part: (r) => (r <= 1 ? PART.jersey : PART.skin) },
    )
    b.loft(
      [
        flatRing(0, 1.19, z, 0.04, 0.04, 1, 0.9),
        flatRing(0, 1.14, z, 0.05, 0.046, 1, 0.95),
        flatRing(0, 1.07, z, 0.05, 0.045, 1, 1),
        flatRing(0, 0.965, z, 0.034, 0.031, 1, 1),
        flatRing(0, 0.955, z, 0.042, 0.037, 1, 0.85),
        flatRing(0, 0.92, z, 0.041, 0.035, 1, 1),
        flatRing(0.004, 0.875, z, 0.05, 0.028, 1.15, 1),
        flatRing(0.006, 0.835, z, 0.049, 0.025, 1.2, 1),
        flatRing(0.006, 0.822, z, 0.04, 0.018, 1.2, 0.8),
      ],
      {
        segments: 14,
        bone: fore,
        part: (r) => (r <= 3 ? PART.skin : PART.accent),
        capStart: true,
        capEnd: true,
      },
    )
    // Four fingers, a little curled, and a thumb.
    for (let f = 0; f < 4; f += 1) {
      const x = -0.032 + f * 0.0245
      const long = f === 0 ? 0.075 : f === 3 ? 0.088 : 0.1
      b.tube(
        [
          { p: [x, 0.84, z], r: 0.0135 },
          { p: [x * 1.1, 0.84 - long * 0.55, z - side * 0.008], r: 0.0125 },
          { p: [x * 1.1, 0.84 - long * 0.9, z - side * 0.028], r: 0.0115 },
          { p: [x * 1.1, 0.84 - long, z - side * 0.036], r: 0.004 },
        ],
        { sides: 7, bone: fore, part: PART.accent },
      )
    }
    b.tube(
      [
        { p: [0.028, 0.9, z - side * 0.006], r: 0.0165 },
        { p: [0.064, 0.862, z - side * 0.018], r: 0.0145 },
        { p: [0.074, 0.822, z - side * 0.028], r: 0.0125 },
        { p: [0.074, 0.806, z - side * 0.03], r: 0.004 },
      ],
      { sides: 7, bone: fore, part: PART.accent },
    )
  }
  return b.build()
}
