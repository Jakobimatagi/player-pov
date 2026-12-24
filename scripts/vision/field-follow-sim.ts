/**
 * Run the field follower on a synthetic panning play and print how far its fit drifts from the
 * truth. Usage: npx tsx scripts/vision/field-follow-sim.ts [fps=30] [pan=22] [zoom=1.25]
 */
import { fieldConfig } from '../../src/field/fieldConfig'
import { calibrate, invert, projectW, type Point } from '../../src/vision/calibrate'
import { FieldFollower } from '../../src/vision/fieldFollow'
import { syntheticPlay, rng } from '../../tests/support/syntheticFilm'

const cfg = fieldConfig('NFHS')
const args = new Map(process.argv.slice(2).map((a) => a.split('=') as [string, string]))
const fps = Number(args.get('fps') ?? 30)
const pan = Number(args.get('pan') ?? 22)
const zoom = Number(args.get('zoom') ?? 1.25)
const frames = syntheticPlay({ cfg, fps, panYd: pan, zoom })
const rand = rng(3)
let follower: FieldFollower | null = null
let worstAll = 0
let fails = 0
let n = 0
for (const f of frames) {
  const G = invert(f.H)
  if (!follower) {
    // Coach's four taps, 2 px off each.
    const marks = [
      { x: 35, y: cfg.hashY[0] },
      { x: 35, y: cfg.hashY[1] },
      { x: 45, y: cfg.hashY[1] },
      { x: 45, y: cfg.hashY[0] },
    ]
    const pairs = marks.map((m) => {
      const q = projectW(G, m)
      return { image: { x: q.x + (rand() - 0.5) * 4, y: q.y + (rand() - 0.5) * 4 }, field: m }
    })
    follower = new FieldFollower(calibrate(pairs), { cfg })
    continue
  }
  const t0 = performance.now()
  const fit = follower.next(f.img)
  const ms = performance.now() - t0
  // Error over on-field pixels in view, near the players.
  let worst = 0
  for (let x = 20; x <= 100; x += 2) {
    for (let y = 2; y <= 51; y += 3) {
      const q = projectW(G, { x, y })
      if (q.w <= 0 || q.x < 0 || q.y < 0 || q.x >= f.img.width || q.y >= f.img.height) continue
      const e = projectW(fit.H, q as Point)
      worst = Math.max(worst, Math.hypot(e.x - x, e.y - y))
    }
  }
  worstAll = Math.max(worstAll, worst)
  if (!fit.ok) fails++
  n++
  if (n % Math.round(fps / 2) === 0 || !fit.ok)
    console.log(
      `t=${f.t.toFixed(2)} ok=${fit.ok} lines=${fit.lines} ticks=${fit.ticks} in=${fit.inliers}/${fit.found} rms=${fit.rmsPx.toFixed(2)}px worst=${worst.toFixed(2)}yd ${ms.toFixed(0)}ms`,
    )
}
console.log(`frames=${n} failed=${fails} worst=${worstAll.toFixed(2)}yd`)
