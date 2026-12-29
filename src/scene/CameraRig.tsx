import { addAfterEffect, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { OrthographicCamera, PerspectiveCamera } from 'three'
import { cameraState } from '../camera/cameraState'
import {
  createCameraClock,
  createRigState,
  resolveAttached,
  stepRig,
  tickCameraClock,
  type RigInput,
} from '../camera/modes'
import { hasFeature, perfStats, qualityState } from '../gfx/quality'
import { clockState } from '../playback/clockState'
import type { CompiledPlay } from '../play/types'
import { createHeadMotion, headMotion } from '../camera/headMotion'
import { prefersStill } from '../lib/motion'
import { gaitRun } from '../play/freeRun'
import { gaitOf, sampleGait } from '../play/gait'
import { holdBall } from './holdBall'
import { poseEngaged, poseHeading, poseXY, publishedBall } from './framePose'
import { HelmetView, type HelmetFrame } from './helmetView'
import { ballHands, createPoseInput, writeOwnArms } from './playerPose'

/** Seconds for the helmet to slide on or off with a camera change. */
const HELMET_ON = 0.28

/** Perspective for POV and Broadcast, orthographic for Top-down. Priority 1. */
export function CameraRig({ play }: { play: CompiledPlay }) {
  const persp = useMemo(() => new PerspectiveCamera(40, 1, 0.1, 500), [])
  const ortho = useMemo(() => new OrthographicCamera(-1, 1, 1, -1, 0.1, 400), [])
  const rig = useMemo(() => createRigState(), [])
  const set = useThree((s) => s.set)
  const size = useThree((s) => s.size)
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const clock = useMemo(() => createCameraClock(), [])
  const shown = useRef<PerspectiveCamera | OrthographicCamera | null>(null)
  const input = useMemo<RigInput>(
    () => ({
      now: 0,
      dt: 0,
      playT: 0,
      prevPlayT: 0,
      mode: 'broadcast',
      attached: -1,
      povSubject: -1,
      qbIndex: 0,
      count: 0,
      xy: poseXY,
      headingArr: poseHeading,
      ballX: 0,
      ballY: 0,
      ballZ: 0,
      ballCarrier: -1,
      viewWidth: 1,
      viewHeight: 1,
      transitionUntil: 0,
    }),
    [],
  )
  const helmet = useMemo(() => new HelmetView(), [])
  const head = useMemo(() => createHeadMotion(), [])
  const hands = useMemo(() => createPoseInput(), [])
  const gait = useMemo(() => gaitOf(play), [play])
  const worn = useMemo<HelmetFrame>(
    () => ({
      quaternion: persp.quaternion,
      fov: 75,
      aspect: 1,
      heading: 0,
      team: 'offense',
      worn: 0,
      driftX: 0,
      driftY: 0,
    }),
    [persp],
  )
  const qb = play.positions.indexOf('QB')
  const qbIndex = qb >= 0 ? qb : 0

  const apply = (viewWidth: number, viewHeight: number) => {
    const cam = rig.usingOrtho ? ortho : persp
    cam.up.set(rig.upX, rig.upY, rig.upZ)
    cam.position.set(rig.x, rig.y, rig.z)
    cam.lookAt(rig.lookX, rig.lookY, rig.lookZ)
    if (cam === persp && worn.worn > 0) {
      // The rig stays smooth; the head moves on top of it.
      persp.rotateZ(head.roll * worn.worn)
      persp.rotateX(head.pitch * worn.worn)
      persp.translateX(head.side * worn.worn)
      persp.position.y += head.up * worn.worn
    }
    if (cam === persp) {
      const aspect = viewHeight === 0 ? 1 : viewWidth / viewHeight
      const aspectChanged = Math.abs(persp.aspect - aspect) > 0.0001
      if (rig.fovDirty || aspectChanged) {
        persp.fov = rig.fov
        persp.aspect = aspect
        persp.updateProjectionMatrix()
      }
    } else {
      ortho.left = -viewWidth / 2
      ortho.right = viewWidth / 2
      ortho.top = viewHeight / 2
      ortho.bottom = -viewHeight / 2
      ortho.zoom = rig.zoom
      ortho.updateProjectionMatrix()
    }
    if (shown.current !== cam) {
      shown.current = cam
      set({ camera: cam })
    }
  }

  /** The POV player's stride, head and hands at this moment of the play. */
  const wear = (dt: number, playT: number) => {
    const on = cameraState.mode === 'pov' && !rig.usingOrtho
    const still = prefersStill()
    const step = still ? 1 : dt / HELMET_ON
    worn.worn = Math.min(1, Math.max(0, worn.worn + (on ? step : -step)))
    if (worn.worn <= 0) return
    const subject = resolveAttached(input)
    const index = subject >= 0 ? subject : 0
    sampleGait(gait, index, playT, hands.gait)
    gaitRun(play, index, playT, hands.gait)
    headMotion(hands.gait, still, head)
    hands.position = play.positions[index] ?? 'QB'
    hands.heading = poseHeading[index] ?? 0
    ballHands(play, index, playT, hands)
    holdBall(index, hands)
    hands.engaged = poseEngaged[index] ?? 0
    writeOwnArms(hands, helmet.pose.data)
    helmet.pose.buffer.needsUpdate = true
    worn.heading = rig.heading
    worn.team = play.teams[index] ?? 'offense'
    worn.driftX = still ? 0 : Math.max(-0.05, Math.min(0.05, hands.gait.turn * 0.02))
    worn.driftY = still ? 0 : -head.up * 0.35
  }

  const paint = () => {
    gl.info.autoReset = false
    gl.info.reset()
    const cam = shown.current ?? persp
    gl.render(scene, cam)
    if (cam !== persp) return
    worn.fov = persp.fov
    worn.aspect = persp.aspect
    helmet.render(gl, worn)
  }

  const frame = (now: number, dt: number, playT: number) => {
    if (!tickCameraClock(clock, dt, playT, hasFeature(qualityState.level, 'smoothCamera'))) {
      cameraState.movingRef.current = rig.moving
      apply(size.width, size.height)
      paint()
      return
    }
    input.now = now
    input.dt = clock.stepDt
    input.playT = playT
    input.prevPlayT = clock.fromT
    input.mode = cameraState.mode
    input.attached = cameraState.attached
    input.povSubject = cameraState.povSubject
    input.qbIndex = qbIndex
    input.count = play.count
    input.xy = poseXY
    input.headingArr = poseHeading
    input.ballX = publishedBall.x
    input.ballY = publishedBall.y
    input.ballZ = publishedBall.z
    input.ballCarrier = publishedBall.carrierIndex
    input.viewWidth = size.width
    input.viewHeight = size.height
    input.transitionUntil = cameraState.transitionUntil
    stepRig(rig, input)
    wear(clock.stepDt, playT)
    if (worn.worn > 0 && worn.worn < 1) rig.moving = true
    cameraState.movingRef.current = rig.moving
    apply(size.width, size.height)
    paint()
  }

  useEffect(() => {
    return addAfterEffect(() => {
      perfStats.calls = gl.info.render.calls
      perfStats.triangles = gl.info.render.triangles
    })
  }, [gl])

  useEffect(() => () => helmet.dispose(), [helmet])

  useLayoutEffect(() => {
    rig.initialized = false
    frame(performance.now() / 1000, 0, clockState.tRef.current)
    // Snap once the player frame has published poses. frame closes over play.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [play])

  useFrame((_, delta) => {
    // Priority above 0 turns off R3F's render. frame() paints.
    frame(performance.now() / 1000, Math.min(delta, 0.1), clockState.tRef.current)
  }, 1)

  return null
}
