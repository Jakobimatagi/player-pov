/**
 * The no-tap chain on a synthetic play: field from the paint on the snap frame, then the
 * per-frame follow, the ball from where players stand, tracking and the chart labels.
 * Detections are the true feet (no detector here), so this checks the chain, not detection.
 *
 *   npx tsx scripts/vision/auto-chart-sim.ts
 */
import { fieldConfig } from '../../src/field/fieldConfig'
import { autoCalibrate } from '../../src/vision/autoCalibrate'
import { findSnapSpot } from '../../src/vision/autoBall'
import { autoChart } from '../../src/vision/autoChart'
import { project } from '../../src/vision/calibrate'
import { FieldFollower } from '../../src/vision/fieldFollow'
import { track, footPoint, type SeedPlayer } from '../../src/vision/track'
import { positionsFor } from '../../src/film/autoPlay'
import { syntheticPlay } from '../../tests/support/syntheticFilm'

const cfg = fieldConfig('NFHS')
const frames = [
  ...syntheticPlay({ cfg, width: 640, height: 360, fps: 10, seconds: 3.5, panYd: 18 }),
]
const first = frames[0]!
const cal = autoCalibrate(first.img, cfg)
if (!cal) throw new Error('no field from the paint')
const follower = new FieldFollower(cal.H, { cfg })
const Hs = frames.map((f, i) => (i === 0 ? cal.H : follower.next(f.img).H))
const dets = frames.map((f) => ({
  t: f.t,
  detections: f.feet
    .filter((p) => p.px.x > 0 && p.px.x < f.img.width && p.px.y > 0 && p.px.y < f.img.height)
    .map((p) => ({ box: p.box, score: 0.9, team: p.id[0] })),
}))
const snapDets = dets[0]!.detections
const at = snapDets.map((d) => project(Hs[0]!, footPoint(d)))
const truthTeam = snapDets.map((d) => (d.team === 'o' ? 1 : 0))
const ball = findSnapSpot(at.map((p, i) => ({ at: p, team: truthTeam[i]! })))
if (!ball) throw new Error('no ball')
const shift = Math.round((first.feet[0]!.field.x - at[0]!.x) / 5) * 5
console.log(
  'field: lines',
  cal.lines,
  'ticks',
  cal.ticks,
  `(${shift >= 0 ? '+' : ''}${shift} yd from the true yard line)`,
)
console.log(
  'ball',
  ball.spot,
  'offense colour',
  ball.offenseTeam,
  'conf',
  ball.confidence.toFixed(2),
)
const placed = at.map((p, i) => ({
  id: `p${i}`,
  team: (truthTeam[i] === ball.offenseTeam ? 'offense' : 'defense') as 'offense' | 'defense',
  at: p,
}))
const pos = positionsFor(placed, ball.spot)
const seeds: SeedPlayer[] = placed.map((p) => ({ ...p, position: pos.get(p.id) ?? 'WR' }))
const tracks = track((_f, i) => Hs[i]!, seeds, dets, { snapT: 0 })
const chart = autoChart(tracks, ball.spot)
console.log(
  JSON.stringify(
    {
      formation: chart?.formation,
      personnel: chart?.personnel,
      playType: chart?.playType,
      routes: chart?.players.filter((p) => p.route).map((p) => `${p.role} ${p.side} ${p.route}`),
    },
    null,
    1,
  ),
)
console.log('notes', chart?.notes)
