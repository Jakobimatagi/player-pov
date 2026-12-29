import {
  BoxGeometry,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  MeshBasicMaterial,
  NotEqualStencilFunc,
  ReplaceStencilOp,
  type Material,
} from 'three'
import type { Team } from '../play/types'
import {
  PLAYER_MASK,
  PLAYER_SHOE,
  PLAYER_SKIN,
  PLAYER_SKIN_DEEP,
  TEAM_ACCENT,
  TEAM_COLOR,
  TEAM_TRIM,
} from '../theme/playerColors'
import { buildAthlete, jerseyPoint, PART } from './athleteMesh'
import { RIG_GLSL } from './athleteRig'
import { LIGHT_GLSL, SUN } from './lighting'
import type { PlayerVisual } from './playerVisual'

/** Jersey, pants, skin, facemask, helmet shell, accent, dark: the order of `PART`. */
function partColors(team: Team): Color[] {
  return [
    TEAM_COLOR[team],
    TEAM_TRIM[team],
    PLAYER_SKIN,
    PLAYER_MASK,
    TEAM_TRIM[team],
    TEAM_ACCENT[team],
    PLAYER_SHOE,
  ].map((css) => new Color(css))
}

/** Lit and posed in the shader: one draw call a side, no three.js lights. */
export function createAthleteMaterial(team: Team): MeshBasicMaterial {
  const material = new MeshBasicMaterial()
  const parts = partColors(team)
  const deep = new Color(PLAYER_SKIN_DEEP)
  const slotShift = team === 'offense' ? 0.17 : 0.61
  material.onBeforeCompile = (shader) => {
    shader.uniforms['uParts'] = { value: parts }
    shader.uniforms['uSkinDeep'] = { value: deep }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
${RIG_GLSL}
flat varying float vPart;
flat varying float vTone;
varying float vShade;
varying vec3 vNormalW;
varying vec3 vPosW;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec3 bent = normal;
poseBone(transformed, bent);
vPart = aInfo.y;
vShade = aInfo.z;
vTone = fract(float(gl_InstanceID) * 0.618 + ${slotShift.toFixed(2)});
vNormalW = mat3(modelMatrix) * mat3(instanceMatrix) * bent;
vPosW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uParts[7];
uniform vec3 uSkinDeep;
flat varying float vPart;
flat varying float vTone;
varying float vShade;
varying vec3 vNormalW;
varying vec3 vPosW;
${LIGHT_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
int part = int(vPart + 0.5);
vec3 base = uParts[part];
if (part == ${PART.skin}) base = mix(base, uSkinDeep, vTone);
vec3 nW = normalize(vNormalW);
vec3 toEye = normalize(cameraPosition - vPosW);
diffuseColor.rgb = base * sceneLight(nW) * vShade;
if (part == ${PART.shell} || part == ${PART.mask}) {
  float edge = pow(1.0 - max(dot(nW, toEye), 0.0), 4.0);
  diffuseColor.rgb += vec3(0.85) * sceneGloss(nW, toEye, 60.0) + vec3(0.10, 0.12, 0.15) * edge;
} else {
  float edge = pow(1.0 - max(dot(nW, toEye), 0.0), 3.0);
  diffuseColor.rgb += base * edge * 0.18;
}`,
      )
  }
  material.customProgramCacheKey = () => `athlete-${slotShift}`
  return material
}

/**
 * The player's shadow: the same body pressed flat along the sun, darkening each pixel of turf
 * once (the stencil stops a leg and a torso from adding up).
 */
export function createShadowMaterial(): Material {
  const material = new MeshBasicMaterial({
    // raw colour: shadow, black at part strength
    color: '#000000',
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: NotEqualStencilFunc,
    stencilZPass: ReplaceStencilOp,
  })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${RIG_GLSL}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec3 bent = normal;
poseBone(transformed, bent);`,
      )
      .replace(
        '#include <project_vertex>',
        `vec4 onTurf = instanceMatrix * vec4(transformed, 1.0);
onTurf.xz -= vec2(${(SUN[0] / SUN[1]).toFixed(4)}, ${(SUN[2] / SUN[1]).toFixed(4)}) * max(onTurf.y, 0.0);
onTurf.y = 0.04;
vec4 mvPosition = modelViewMatrix * onTurf;
gl_Position = projectionMatrix * mvPosition;`,
      )
  }
  material.customProgramCacheKey = () => 'athlete-shadow'
  return material
}

/** Numbers wrapped onto the chest and back, and a small pair on the shoulder pads. */
function buildNumbers(): BufferGeometry {
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const quad = (
    a: readonly number[],
    b: readonly number[],
    c: readonly number[],
    d: readonly number[],
    [u0, u1, v0, v1]: readonly [number, number, number, number],
    n: readonly number[],
  ) => {
    positions.push(...a, ...b, ...c, ...a, ...c, ...d)
    uvs.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1)
    for (let i = 0; i < 6; i += 1) normals.push(...n)
  }
  const columns = 6
  const wrap = (middle: number, y0: number, y1: number, half: number) => {
    // Runs left to right as seen by someone facing the number.
    const point = (u: number, y: number) => {
      const want = (0.5 - u) * 2 * half * (middle === 0 ? 1 : -1)
      let lo = -Math.PI / 2
      let hi = Math.PI / 2
      for (let k = 0; k < 24; k += 1) {
        const mid = (lo + hi) / 2
        const z = jerseyPoint(y, middle + (middle === 0 ? mid : -mid))[2]
        if (z < want) lo = mid
        else hi = mid
      }
      return jerseyPoint(y, middle + (middle === 0 ? lo : -lo), 0.016)
    }
    // One row per change in the chest's slope, or the middle of a number sinks into it.
    const rows = [y0, 1.17, 1.33, y1]
    for (let i = 0; i < columns; i += 1) {
      const u0 = i / columns
      const u1 = (i + 1) / columns
      const n = [middle === 0 ? 1 : -1, 0, 0]
      for (let r = 1; r < rows.length; r += 1) {
        const lo = rows[r - 1] ?? y0
        const hi = rows[r] ?? y1
        const v0 = (lo - y0) / (y1 - y0)
        const v1 = (hi - y0) / (y1 - y0)
        quad(point(u0, lo), point(u1, lo), point(u1, hi), point(u0, hi), [u0, u1, v0, v1], n)
      }
    }
  }
  wrap(0, 1.1, 1.49, 0.2)
  wrap(Math.PI, 1.05, 1.5, 0.215)
  for (const side of [-1, 1]) {
    const low = [0.495 * side, 1.39]
    const high = [0.38 * side, 1.62]
    const h = 0.138
    const n = [0, 0.45, 0.89 * side]
    const at = (x: number, edge: readonly number[]) => [x, edge[1] ?? 0, edge[0] ?? 0]
    quad(
      at(-h * side, low),
      at(h * side, low),
      at(h * side, high),
      at(-h * side, high),
      [0, 1, 0, 1],
      n,
    )
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  return geometry
}

/** Same reach as the body it stands in for: a tap near a player still lands. */
function buildPick(): BufferGeometry {
  const geometry = new BoxGeometry(0.5, 2.02, 1.24)
  geometry.translate(0.09, 1.01, 0)
  return geometry
}

/** A football player with a running rig. Feet at the origin, +X forward. */
export const athleteVisual: PlayerVisual = {
  geometry: buildAthlete('full'),
  liteGeometry: buildAthlete('lite'),
  numberGeometry: buildNumbers(),
  pickGeometry: buildPick(),
  createMaterial: createAthleteMaterial,
  createShadowMaterial,
  pickScale: 1.5,
  povHideRadius: 0.4,
}
