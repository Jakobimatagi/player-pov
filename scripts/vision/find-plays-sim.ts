/**
 * Run the play finder on a synthetic continuous game: eight plays, each with players walking to
 * the line, a still set, a burst with the camera panning to follow, then players walking back and
 * the camera drifting home. Prints found plays against the truth.
 * Usage: npx tsx scripts/vision/find-plays-sim.ts
 */
import { fieldConfig } from '../../src/field/fieldConfig'
import { compareThumbs, segmentPlays, toGrey, type MotionSample } from '../../src/film/findPlays'
import { renderFrame, rng, samplePlayers, type SimPlayer } from '../../tests/support/syntheticFilm'

const cfg = fieldConfig('NFHS')
const FPS = 3
const W = 160
const H = 90
const rand = rng(5)
const base = samplePlayers(40)

// One cycle: 0–4 s walk to the line, 4–7 s set, snap at 7 s, play 7–13 s, 13–26 s walk back.
const CYCLE = 26
const SNAP = 7
const PLAY = 6
const plays = 8
const truth = Array.from({ length: plays }, (_, k) => ({
  start: k * CYCLE + SNAP,
  end: k * CYCLE + SNAP + PLAY,
}))

function phase(t: number) {
  const k = Math.floor(t / CYCLE)
  return { k, u: t - k * CYCLE }
}
const players: SimPlayer[] = base.map((p, i) => ({
  ...p,
  at: (t) => {
    const { k, u } = phase(t)
    const shift = (k % 3) * 6 // the line of scrimmage moves between plays
    const set = p.at(0)
    if (u < 4) {
      // Walking up from a huddle 6 yd back, with a little wander.
      const f = u / 4
      return { x: set.x + shift - 6 * (1 - f), y: set.y + Math.sin(i + u) * (1 - f) }
    }
    if (u < SNAP) return { x: set.x + shift, y: set.y }
    if (u < SNAP + PLAY) {
      const q = p.at(u - SNAP)
      return { x: q.x + shift, y: q.y }
    }
    const end = p.at(PLAY)
    const f = Math.min(1, (u - SNAP - PLAY) / (CYCLE - SNAP - PLAY))
    return {
      x: end.x + shift + (set.x - 6 - end.x) * f * 0.5,
      y: end.y + (set.y - end.y) * f * 0.5,
    }
  },
}))

const motion: MotionSample[] = []
let prev: Uint8Array | null = null
const total = plays * CYCLE
for (let n = 0; n <= total * FPS; n++) {
  const t = n / FPS
  const { k, u } = phase(t)
  const shift = (k % 3) * 6
  // Camera: holds before the snap, pans downfield with the play, drifts back after.
  const pan =
    u < SNAP
      ? 0
      : u < SNAP + PLAY
        ? ((u - SNAP) / PLAY) * 18
        : 18 * (1 - Math.min(1, (u - SNAP - PLAY) / 6))
  const cam = {
    at: [48 + shift, -45, 22] as [number, number, number],
    look: { x: 48 + shift + pan, y: 27 },
    focal: W * 1.6,
    width: W,
    height: H,
  }
  const f = renderFrame(cam, players, t, cfg, 6, rand)
  // Box-average 2×2 down to 80×45.
  const small = new Uint8ClampedArray(80 * 45 * 4)
  for (let y = 0; y < 45; y++)
    for (let x = 0; x < 80; x++)
      for (let c = 0; c < 4; c++) {
        const d = f.img.data
        const at = (xx: number, yy: number) => d[(yy * W + xx) * 4 + c]!
        small[(y * 80 + x) * 4 + c] =
          (at(2 * x, 2 * y) +
            at(2 * x + 1, 2 * y) +
            at(2 * x, 2 * y + 1) +
            at(2 * x + 1, 2 * y + 1)) /
          4
      }
  const grey = toGrey(small)
  motion.push({
    t,
    ...(prev ? compareThumbs(prev, grey) : { diff: 0, camera: 0, residual: 0, panX: 0 }),
  })
  prev = grey
}
const found = segmentPlays(motion, total)
console.log('truth:', truth.map((p) => `${p.start}-${p.end}`).join(' '))
console.log('found:', found.map((p) => `${p.start.toFixed(1)}-${p.end.toFixed(1)}`).join(' '))
const hits = truth.filter((tp) =>
  found.some((f) => f.start <= tp.start + 0.5 && f.end >= tp.end - 0.5),
)
console.log(`covered ${hits.length}/${truth.length}, found ${found.length}`)
