import {
  DoubleSide,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Scene,
  type Quaternion,
  type WebGLRenderer,
} from 'three'
import type { Team } from '../play/types'
import { HELMET_LINING, HELMET_STEEL } from '../theme/playerColors'
import { buildOwnArms } from './athleteMesh'
import { attachPose, createPoseBuffer } from './athleteRig'
import { createAthleteMaterial } from './athleteVisual'
import { buildLining, buildMask } from './helmetMesh'
import { LIGHT_GLSL } from './lighting'

/** Painted steel under the same sun as the field. Its edges fade, like a bar held to the eye. */
function createSteel(): MeshBasicMaterial {
  const material = new MeshBasicMaterial({ color: HELMET_STEEL, transparent: true })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vNormalW;\nvarying vec3 vPosW;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vNormalW = mat3(modelMatrix) * normal;
vPosW = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vNormalW;\nvarying vec3 vPosW;\n${LIGHT_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 nW = normalize(vNormalW);
vec3 toEye = normalize(cameraPosition - vPosW);
float facing = max(dot(nW, toEye), 0.0);
vec3 turf = vec3(0.10, 0.17, 0.07) * max(-nW.y, 0.0);
diffuseColor.rgb = diffuseColor.rgb * (sceneLight(nW) * 0.8 + turf) + vec3(0.55) * sceneGloss(nW, toEye, 28.0);
diffuseColor.rgb += vec3(0.16, 0.19, 0.23) * smoothstep(0.2, 1.0, nW.y);
diffuseColor.a *= smoothstep(0.0, 0.42, facing);`,
      )
  }
  material.customProgramCacheKey = () => 'helmet-steel'
  return material
}

function createLining(): MeshBasicMaterial {
  const material = new MeshBasicMaterial({
    color: HELMET_LINING,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    forceSinglePass: true,
  })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aSoft;\nvarying float vSoft;',
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSoft = aSoft;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSoft;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vSoft;')
  }
  material.customProgramCacheKey = () => 'helmet-lining'
  return material
}

/** What the helmet needs to know about the frame it is drawn over. */
export interface HelmetFrame {
  quaternion: Quaternion
  fov: number
  aspect: number
  /** The way the player's body faces, radians. The arms follow it; the mask follows the eyes. */
  heading: number
  team: Team
  /** 0 is off the picture, 1 is on. It slides down like a helmet going on. */
  worn: number
  /** The shell lags the head a little, as a share of the view. */
  driftX: number
  driftY: number
}

/** Eye above the turf and ahead of the body, matching the POV rig. */
const EYE_UP = 1.75
const EYE_AHEAD = 0.15

/**
 * The player's own helmet and arms. They are a second small scene drawn over the first with a
 * fresh depth buffer, so another player can never poke through the mask.
 */
export class HelmetView {
  /** The arms' joint angles, written each frame by the camera rig (`writeOwnArms`). */
  readonly pose = createPoseBuffer(1)
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(75, 1, 0.02, 4)
  private readonly shell = new Group()
  private readonly body = new Group()
  private readonly mask = new Mesh(undefined, createSteel())
  private readonly lining = new Mesh(undefined, createLining())
  private readonly arms: Record<Team, InstancedMesh>
  private aspect = 0
  private fov = 0

  constructor() {
    const geometry = buildOwnArms()
    attachPose(geometry, this.pose)
    const own = (team: Team) => {
      const mesh = new InstancedMesh(geometry, createAthleteMaterial(team), 1)
      mesh.frustumCulled = false
      mesh.position.set(-EYE_AHEAD, -EYE_UP, 0)
      return mesh
    }
    this.arms = { offense: own('offense'), defense: own('defense') }
    this.body.add(this.arms.offense, this.arms.defense)
    this.mask.frustumCulled = false
    this.lining.frustumCulled = false
    this.mask.renderOrder = 1
    this.lining.renderOrder = 2
    this.shell.add(this.mask, this.lining)
    this.scene.add(this.shell, this.body)
  }

  private fit(aspect: number, fov: number): void {
    if (Math.abs(aspect - this.aspect) < 0.002 && Math.abs(fov - this.fov) < 0.05) return
    this.aspect = aspect
    this.fov = fov
    const half = Math.tan((fov * Math.PI) / 360)
    this.mask.geometry.dispose()
    this.lining.geometry.dispose()
    this.mask.geometry = buildMask(aspect, half)
    this.lining.geometry = buildLining(aspect, half)
    this.camera.aspect = aspect
    this.camera.fov = fov
    this.camera.updateProjectionMatrix()
  }

  render(gl: WebGLRenderer, frame: HelmetFrame): void {
    if (frame.worn <= 0) return
    this.fit(frame.aspect, frame.fov)
    this.camera.quaternion.copy(frame.quaternion)
    this.shell.quaternion.copy(frame.quaternion)
    // Off is a mask twice the size of the view: every bar is past the edge.
    const size = 1 + (1 - frame.worn) * 1.6
    this.shell.scale.set(size, size, 1)
    const half = Math.tan((frame.fov * Math.PI) / 360) * 0.18
    this.shell.position
      .set(frame.driftX * half * frame.aspect, frame.driftY * half, 0)
      .applyQuaternion(frame.quaternion)
    this.body.rotation.y = frame.heading
    this.body.visible = frame.worn > 0.99
    this.arms.offense.visible = frame.team === 'offense'
    this.arms.defense.visible = frame.team === 'defense'
    const auto = gl.autoClear
    gl.autoClear = false
    gl.clearDepth()
    gl.render(this.scene, this.camera)
    gl.autoClear = auto
  }

  dispose(): void {
    this.mask.geometry.dispose()
    this.lining.geometry.dispose()
    this.arms.offense.geometry.dispose()
    for (const mesh of [this.mask, this.lining, this.arms.offense, this.arms.defense]) {
      ;(mesh.material as MeshBasicMaterial).dispose()
    }
  }
}
