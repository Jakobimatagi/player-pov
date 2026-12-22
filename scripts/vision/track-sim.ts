/**
 * Track 22 synthetic players through a panning play three ways (snap calibration only, the
 * field follower's per-frame fit, the true per-frame homography) and count how many stay within
 * a yard of the truth. Usage: npx tsx scripts/vision/track-sim.ts [fps=10] [pan=30] [debug=1]
 */
import { fieldConfig } from '../../src/field/fieldConfig'
import type { Position } from '../../src/play/types'
import { calibrate, invert, projectW, type Mat3 } from '../../src/vision/calibrate'
import { FieldFollower } from '../../src/vision/fieldFollow'
import { track, type FrameDetections, type SeedPlayer } from '../../src/vision/track'
import { rng, syntheticPlay, type SimFrame } from '../../tests/support/syntheticFilm'

const cfg = fieldConfig('NFHS')
const args = new Map(process.argv.slice(2).map((a) => a.split('=') as [string, string]))
const fps = Number(args.get('fps') ?? 10)
const pan = Number(args.get('pan') ?? 30)
const zoom = Number(args.get('zoom') ?? 1.35)
const drop = Number(args.get('drop') ?? 0.15)
const rand = rng(11)
const frames: SimFrame[] = [...syntheticPlay({ cfg, fps, panYd: pan, zoom })]

// Coach's taps on the snap frame, 2 px off.
const G0 = invert(frames[0]!.H)
const marks = [
  { x: 35, y: cfg.hashY[0] },
  { x: 35, y: cfg.hashY[1] },
  { x: 45, y: cfg.hashY[1] },
  { x: 45, y: cfg.hashY[0] },
]
const snapH = calibrate(
  marks.map((m) => {
    const q = projectW(G0, m)
    return { image: { x: q.x + (rand() - 0.5) * 4, y: q.y + (rand() - 0.5) * 4 }, field: m }
  }),
)
const follower = new FieldFollower(snapH, { cfg })
const followed: Mat3[] = frames.map((f, i) => (i === 0 ? snapH : follower.next(f.img).H))

const dets: FrameDetections[] = frames.map((f) => ({
  t: f.t,
  detections: f.feet
    .filter((p) => p.px.x > 0 && p.px.x < f.img.width && p.px.y > 0 && p.px.y < f.img.height)
    .filter(() => rand() > drop)
    .map((p) => {
      const jx = (rand() - 0.5) * 4
      const jy = (rand() - 0.5) * 4
      return {
        box: { x: p.box.x + jx, y: p.box.y + jy, w: p.box.w, h: p.box.h },
        score: 0.8,
      }
    }),
}))

const pos = (id: string): Position =>
  id.startsWith('o:OL')
    ? 'LG'
    : id.startsWith('o:WR')
      ? 'WR'
      : id === 'o:QB'
        ? 'QB'
        : id === 'o:RB'
          ? 'RB'
          : id.startsWith('d:DL')
            ? 'DT'
            : id.startsWith('d:LB')
              ? 'LB'
              : 'CB'
const seeds: SeedPlayer[] = frames[0]!.feet.map((p) => ({
  id: p.id,
  team: p.id.startsWith('o:') ? 'offense' : 'defense',
  position: pos(p.id),
  at: p.field,
}))

function score(name: string, H: Mat3 | ((f: FrameDetections, i: number) => Mat3)) {
  const res = track(H, seeds, dets, { snapT: 0 })
  let held = 0
  let fixes = 0
  const checks = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]
  for (const pl of res.players) {
    let miss = 0
    for (const c of checks) {
      const k = Math.round(c * fps)
      const pt = pl.points[k]
      const foot = frames[k]!.feet.find((f) => f.id === pl.id)!
      const img = frames[k]!.img
      // Out of frame: nobody can track him there, so it isn't counted.
      if (foot.px.x < 0 || foot.px.y < 0 || foot.px.x >= img.width || foot.px.y >= img.height)
        continue
      const truth = foot.field
      if (!pt || pt.state === 'lost' || Math.hypot(pt.x - truth.x, pt.y - truth.y) > 1) miss++
    }
    fixes += miss
    if (miss === 0) held++
  }
  console.log(
    `${name.padEnd(22)} held while in view: ${held}/22   fixes: ${fixes} (${(fixes / 22).toFixed(1)} per player)`,
  )
}
score('snap calibration only', snapH)
score('per-frame field fit', (_f, i) => followed[i]!)
score('true camera', (_f, i) => frames[i]!.H)
if (args.get('debug')) {
  const res = track((_f, i) => frames[i]!.H, seeds, dets, { snapT: 0 })
  for (const pl of res.players) {
    const row = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4].map((c) => {
      const k = Math.round(c * fps)
      const pt = pl.points[k]!
      const tr = frames[k]!.feet.find((f) => f.id === pl.id)!.field
      return `${Math.hypot(pt.x - tr.x, pt.y - tr.y).toFixed(1)}${pt.state[0]}`
    })
    console.log(pl.id.padEnd(8), row.join(' '))
  }
}
