import { useFrame } from '@react-three/fiber'
import { useLayoutEffect, useMemo, useRef } from 'react'
import {
  Color,
  Euler,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Mesh,
} from 'three'
import { cameraState } from '../camera/cameraState'
import { hasFeature, qualityState, showNumber } from '../gfx/quality'
import { povFade } from '../camera/modes'
import type { CompiledPlay } from '../play/types'
import { yardsToWorld } from '../play/coords'
import { clockState } from '../playback/clockState'
import { sampleBall } from '../play/ball'
import { ballRun, gaitRun, poseRun } from '../play/freeRun'
import { samplePlayer } from '../play/sample'
import type { BallPose, PlayerPose } from '../play/types'
import { useThemePalette } from '../theme/useScenePalette'
import { Ball } from './Ball'
import { poseEngaged, poseHeading, poseVel, poseXY, publishedBall } from './framePose'
import { withInstanceFade } from './instanceFade'
import { buildJerseyAtlas, createNumberMaterial, jerseyCells } from './jerseyAtlas'
import { athleteVisual } from './athleteVisual'
import { attachPose, createPoseBuffer, type PoseBuffer } from './athleteRig'
import {
  ballHands,
  build,
  createPoseInput,
  BALL_COCK,
  engagement,
  palm,
  POSE_SIZE,
  writePose,
} from './playerPose'
import { createPickMaterial, type PlayerVisual } from './playerVisual'
import { gaitOf, sampleGait } from '../play/gait'
import { TEAM_NUMBER } from '../theme/playerColors'
import { ballChange, holdBall } from './holdBall'

const matrix = new Matrix4()
const quaternion = new Quaternion()
const position = new Vector3()
const scale = new Vector3(1, 1, 1)
const euler = new Euler()
const pose: PlayerPose = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, speed: 0 }
const world = { x: 0, y: 0, z: 0 }
/** Jersey numbers take the side's own ink; the attached player's take the theme highlight. */
const numberInk = {
  offense: new Color(TEAM_NUMBER.offense),
  defense: new Color(TEAM_NUMBER.defense),
}
const hands = createPoseInput()
/** The ball once a player run by hand has changed what happens to it. */
const looseBall: BallPose = { ...publishedBall }

function hiddenIndex(): number {
  if (cameraState.mode !== 'pov') return -1
  if (cameraState.attached >= 0) return cameraState.attached
  return cameraState.povSubject
}

function fadeOf(playerIndex: number, self: number, radius: number): number {
  if (self < 0 || playerIndex === self) return 1
  const face = poseHeading[self] ?? 0
  const eyeX = (poseXY[self * 2] ?? 0) + Math.cos(face) * 0.15
  const eyeY = (poseXY[self * 2 + 1] ?? 0) + Math.sin(face) * 0.15
  const dist = Math.hypot(
    eyeX - (poseXY[playerIndex * 2] ?? 0),
    eyeY - (poseXY[playerIndex * 2 + 1] ?? 0),
    0.75,
  )
  return povFade(dist, radius)
}

function sizePlayer(play: CompiledPlay, i: number, shown: boolean): void {
  const wide = shown ? build(play.positions[i] ?? 'WR') : 0
  scale.set(wide, shown ? 1 : 0, wide)
}

/** Distance to the closest player on the other side. */
function nearestAcross(play: CompiledPlay, i: number): number {
  const team = play.teams[i]
  const x = poseXY[i * 2] ?? 0
  const y = poseXY[i * 2 + 1] ?? 0
  let best = Infinity
  for (let k = 0; k < play.count; k += 1) {
    if (play.teams[k] === team) continue
    best = Math.min(best, Math.hypot(x - (poseXY[k * 2] ?? 0), y - (poseXY[k * 2 + 1] ?? 0)))
  }
  return best
}

/** The slot's joint angles, copied from the frame's one table of poses. */
function copyPoses(to: PoseBuffer, indexes: readonly number[], from: Float32Array): void {
  indexes.forEach((playerIndex, slot) => {
    const start = playerIndex * POSE_SIZE
    for (let k = 0; k < POSE_SIZE; k += 1) to.data[slot * POSE_SIZE + k] = from[start + k] ?? 0
  })
  to.buffer.needsUpdate = true
}

function writeFromSample(
  play: CompiledPlay,
  mesh: InstancedMesh | null,
  indexes: readonly number[],
  hide: number,
  radius: number,
): void {
  if (mesh == null) return
  const fadeAttr = mesh.geometry.getAttribute('aFade')
  indexes.forEach((playerIndex, slot) => {
    const x = poseXY[playerIndex * 2] ?? 0
    const y = poseXY[playerIndex * 2 + 1] ?? 0
    const heading = poseHeading[playerIndex] ?? 0
    const gone = playerIndex === hide
    sizePlayer(play, playerIndex, !gone)
    yardsToWorld(x, y, 0, world)
    position.set(world.x, world.y, world.z)
    euler.set(0, heading, 0)
    quaternion.setFromEuler(euler)
    matrix.compose(position, quaternion, scale)
    mesh.setMatrixAt(slot, matrix)
    if (fadeAttr != null) fadeAttr.setX(slot, gone ? 1 : fadeOf(playerIndex, hide, radius))
  })
  mesh.instanceMatrix.needsUpdate = true
  mesh.computeBoundingSphere()
  if (fadeAttr != null) fadeAttr.needsUpdate = true
}

interface BodyPair {
  full: BufferGeometry
  lite: BufferGeometry
}

function bodyPair(visual: PlayerVisual): BodyPair {
  return {
    full: visual.geometry.clone(),
    lite: (visual.liteGeometry ?? visual.geometry).clone(),
  }
}

/** Height of a ball lying on the turf. */
const BALL_DOWN = 0.13
/** Seconds for the snap to come up off the turf to the hand height the play data uses. */
const SNAP_LIFT = 0.12
/** Seconds for a throw to leave the hand and join its drawn path. */
const RELEASE = 0.16
/** Turns a second on a thrown ball. */
const SPIRAL = 7

/** Carries the ball back in the thrower's hand as he cocks, and lets it go from there. */
function rideThrow(play: CompiledPlay, mesh: Mesh, time: number, poses: Float32Array): void {
  const ball = play.ball
  for (let k = 0; k < ball.count; k += 1) {
    const from = ball.from[k] ?? -1
    if (ball.kind[k] !== 1 || from < 0 || play.positions[from] === 'C') continue
    const since = time - (ball.t0[k] ?? 0)
    if (since < -BALL_COCK || since > RELEASE) continue
    // He may not have the ball to throw, once a player has left the drawn play.
    if (ballChange.on && publishedBall.carrierIndex !== (since < 0 ? from : -1)) continue
    const held = since < 0 ? Math.min(1, (since + BALL_COCK) / 0.2) : 1 - since / RELEASE
    const [ahead, up, right] = palm(poses, from * POSE_SIZE, 'right')
    const heading = poseHeading[from] ?? 0
    const c = Math.cos(heading)
    const s = Math.sin(heading)
    yardsToWorld(poseXY[from * 2] ?? 0, poseXY[from * 2 + 1] ?? 0, 0, world)
    position.set(world.x + c * ahead + s * right, up + 0.08, world.z - s * ahead + c * right)
    mesh.position.lerp(position, held)
  }
}

/**
 * Before the snap the ball lies on the turf under the center's hand. In the air it points
 * along its path and spirals; in a runner's hands it lies across him.
 */
function placeBall(play: CompiledPlay, mesh: Mesh | null, time: number, poses: Float32Array): void {
  if (mesh == null) return
  const ball = play.ball
  const snapAt = ball.count > 0 && ball.kind[0] === 0 ? (ball.t1[0] ?? 0) : -Infinity
  const underCenter = play.positions[ball.from[0] ?? -1] === 'C'
  const lifted = underCenter ? Math.min(1, Math.max(0, (time - snapAt) / SNAP_LIFT)) : 1
  const height = BALL_DOWN + (publishedBall.z - BALL_DOWN) * lifted
  yardsToWorld(publishedBall.x, publishedBall.y, height, world)
  mesh.position.set(world.x, world.y, world.z)
  rideThrow(play, mesh, time, poses)
  const carrier = publishedBall.carrierIndex
  if (carrier >= 0) {
    const across = lifted < 1 ? 0 : 0.9
    mesh.rotation.set(0, (poseHeading[carrier] ?? 0) + across, 0, 'YZX')
    return
  }
  const flat = Math.hypot(publishedBall.vx, publishedBall.vy)
  // A dropped ball lies still.
  if (flat === 0 && publishedBall.vz === 0) return
  mesh.rotation.set(
    time * SPIRAL * Math.PI * 2,
    Math.atan2(publishedBall.vy, publishedBall.vx),
    Math.atan2(publishedBall.vz, flat),
    'YZX',
  )
}

/** Instanced bodies from a PlayerVisual, their shadows, and one number mesh. */
export function Players({
  play,
  t = 0,
  visual = athleteVisual,
}: {
  play: CompiledPlay
  t?: number
  visual?: PlayerVisual
}) {
  const ballRef = useRef<Mesh>(null)
  const offenseRef = useRef<InstancedMesh>(null)
  const defenseRef = useRef<InstancedMesh>(null)
  const numbersRef = useRef<InstancedMesh>(null)
  const offensePickRef = useRef<InstancedMesh>(null)
  const defensePickRef = useRef<InstancedMesh>(null)
  const offenseShadowRef = useRef<InstancedMesh>(null)
  const defenseShadowRef = useRef<InstancedMesh>(null)
  const offenseGeo = useMemo(() => bodyPair(visual), [visual])
  const defenseGeo = useMemo(() => bodyPair(visual), [visual])
  const pickGeo = useMemo(() => {
    const geo = visual.pickGeometry.clone()
    geo.scale(visual.pickScale, visual.pickScale, visual.pickScale)
    return geo
  }, [visual])
  const pickMat = useMemo(() => createPickMaterial(), [])
  const offenseMat = useMemo(() => withInstanceFade(visual.createMaterial('offense')), [visual])
  const defenseMat = useMemo(() => withInstanceFade(visual.createMaterial('defense')), [visual])
  const shadowMat = useMemo(() => visual.createShadowMaterial?.() ?? null, [visual])
  const numberGeo = useMemo(() => visual.numberGeometry.clone(), [visual])
  const numberMat = useMemo(() => createNumberMaterial(buildJerseyAtlas()), [])
  const highlightCss = useThemePalette().field.highlight
  const highlight = useMemo(() => new Color(highlightCss), [highlightCss])
  const offense = useMemo(
    () => play.teams.flatMap((team, index) => (team === 'offense' ? [index] : [])),
    [play],
  )
  const defense = useMemo(
    () => play.teams.flatMap((team, index) => (team === 'defense' ? [index] : [])),
    [play],
  )
  const order = useMemo(() => [...offense, ...defense], [offense, defense])
  const gait = useMemo(() => gaitOf(play), [play])
  const poses = useMemo(
    () => ({
      all: new Float32Array(play.count * POSE_SIZE),
      offense: createPoseBuffer(Math.max(1, offense.length)),
      defense: createPoseBuffer(Math.max(1, defense.length)),
      numbers: createPoseBuffer(Math.max(1, order.length)),
    }),
    [play, offense, defense, order],
  )
  const lite = useRef(false)

  const seenT = useRef(t)
  const place = (time: number, dt: number) => {
    for (let i = 0; i < play.count; i += 1) {
      samplePlayer(play, i, time, dt, pose)
      poseRun(play, i, time, pose)
      poseXY[i * 2] = pose.x
      poseXY[i * 2 + 1] = pose.y
      poseHeading[i] = pose.heading
      poseVel[i * 2] = pose.vx
      poseVel[i * 2 + 1] = pose.vy
    }
    sampleBall(play, time, poseXY, poseHeading, poseVel, publishedBall)
    const drawnCarrier = publishedBall.carrierIndex
    // A carrier the drawn play agrees on is already right, from this frame's own poses.
    ballChange.on =
      ballRun(play, time, looseBall) &&
      (looseBall.carrierIndex < 0 || looseBall.carrierIndex !== drawnCarrier)
    if (ballChange.on) Object.assign(publishedBall, looseBall)
    for (let i = 0; i < play.count; i += 1) {
      sampleGait(gait, i, time, hands.gait)
      gaitRun(play, i, time, hands.gait)
      hands.position = play.positions[i] ?? 'WR'
      hands.heading = poseHeading[i] ?? 0
      hands.engaged = engagement(hands.position, nearestAcross(play, i), hands.gait.moved)
      poseEngaged[i] = hands.engaged
      ballHands(play, i, time, hands)
      holdBall(i, hands)
      writePose(hands, poses.all, i * POSE_SIZE)
    }
    copyPoses(poses.offense, offense, poses.all)
    copyPoses(poses.defense, defense, poses.all)
    copyPoses(poses.numbers, order, poses.all)
    const wantLite = !hasFeature(qualityState.level, 'fullPlayers')
    if (wantLite !== lite.current) {
      lite.current = wantLite
      if (offenseRef.current != null)
        offenseRef.current.geometry = wantLite ? offenseGeo.lite : offenseGeo.full
      if (defenseRef.current != null)
        defenseRef.current.geometry = wantLite ? defenseGeo.lite : defenseGeo.full
    }
    const shadows = hasFeature(qualityState.level, 'shadows')
    for (const [mesh, indexes] of [
      [offenseShadowRef.current, offense],
      [defenseShadowRef.current, defense],
    ] as const) {
      if (mesh == null) continue
      mesh.visible = shadows && cameraState.mode !== 'topdown'
      // The POV player keeps his shadow: it is how he sees himself on the turf.
      if (mesh.visible) writeFromSample(play, mesh, indexes, -1, 0)
    }
    const hide = hiddenIndex()
    writeFromSample(play, offenseRef.current, offense, hide, visual.povHideRadius)
    writeFromSample(play, defenseRef.current, defense, hide, visual.povHideRadius)
    writeFromSample(play, offensePickRef.current, offense, hide, visual.povHideRadius)
    writeFromSample(play, defensePickRef.current, defense, hide, visual.povHideRadius)
    const numbers = numbersRef.current
    if (numbers != null) {
      order.forEach((playerIndex, slot) => {
        const x = poseXY[playerIndex * 2] ?? 0
        const y = poseXY[playerIndex * 2 + 1] ?? 0
        const heading = poseHeading[playerIndex] ?? 0
        const gone = playerIndex === hide
        const attachedNow = cameraState.attached
        const dist =
          attachedNow < 0
            ? 0
            : Math.hypot(
                (poseXY[playerIndex * 2] ?? 0) - (poseXY[attachedNow * 2] ?? 0),
                (poseXY[playerIndex * 2 + 1] ?? 0) - (poseXY[attachedNow * 2 + 1] ?? 0),
              )
        const show = showNumber(qualityState.level, attachedNow, playerIndex, dist)
        sizePlayer(play, playerIndex, !gone && show)
        yardsToWorld(x, y, 0, world)
        position.set(world.x, world.y, world.z)
        euler.set(0, heading, 0)
        quaternion.setFromEuler(euler)
        matrix.compose(position, quaternion, scale)
        numbers.setMatrixAt(slot, matrix)
        numbers.setColorAt(
          slot,
          playerIndex === cameraState.attached
            ? highlight
            : numberInk[play.teams[playerIndex] ?? 'offense'],
        )
      })
      numbers.instanceMatrix.needsUpdate = true
      if (numbers.instanceColor != null) numbers.instanceColor.needsUpdate = true
    }
    placeBall(play, ballRef.current, time, poses.all)
  }

  useLayoutEffect(() => {
    offensePickRef.current?.layers.set(1)
    defensePickRef.current?.layers.set(1)
    // Both detail levels share one side's poses and fades, so a swap changes only the shape.
    const arm = (pair: BodyPair, count: number, pose: PoseBuffer) => {
      const fade = new InstancedBufferAttribute(new Float32Array(count).fill(1), 1)
      for (const geometry of [pair.full, pair.lite]) {
        geometry.setAttribute('aFade', fade)
        attachPose(geometry, pose)
      }
    }
    arm(offenseGeo, offense.length, poses.offense)
    arm(defenseGeo, defense.length, poses.defense)
    attachPose(numberGeo, poses.numbers)
    if (offensePickRef.current != null) offensePickRef.current.userData['indexes'] = offense
    if (defensePickRef.current != null) defensePickRef.current.userData['indexes'] = defense
    const cells = order.map((index) => play.jerseys[index] ?? 0)
    numberGeo.setAttribute('aCell', jerseyCells(cells))
    place(t, 1)
    seenT.current = t
    // place closes over the latest play; the frame loop reads the clock ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [play, t, offense, defense, order, numberGeo, offenseGeo, defenseGeo, poses])

  useFrame((_, delta) => {
    const time = clockState.tRef.current
    const jump = Math.abs(time - seenT.current)
    place(time, jump > 0.1 ? 1 : Math.min(delta, 0.1))
    seenT.current = time
  }, 0)

  return (
    <group>
      <instancedMesh
        ref={offenseRef}
        args={[offenseGeo.full, offenseMat, offense.length]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={defenseRef}
        args={[defenseGeo.full, defenseMat, defense.length]}
        frustumCulled={false}
      />
      {shadowMat != null && (
        <>
          <instancedMesh
            ref={offenseShadowRef}
            args={[offenseGeo.lite, shadowMat, offense.length]}
            frustumCulled={false}
          />
          <instancedMesh
            ref={defenseShadowRef}
            args={[defenseGeo.lite, shadowMat, defense.length]}
            frustumCulled={false}
          />
        </>
      )}
      <instancedMesh
        ref={offensePickRef}
        args={[pickGeo, pickMat, offense.length]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={defensePickRef}
        args={[pickGeo, pickMat, defense.length]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={numbersRef}
        args={[numberGeo, numberMat, order.length]}
        frustumCulled={false}
      />
      <Ball ref={ballRef} />
    </group>
  )
}
