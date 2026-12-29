import {
  CanvasTexture,
  InstancedBufferAttribute,
  MeshBasicMaterial,
  SRGBColorSpace,
  type Material,
} from 'three'

import { TORSO_GLSL } from './athleteRig'
import { LIGHT_GLSL } from './lighting'

const ATLAS = 1024
const CELLS = 10
/** Readable from across the field: distant numbers blend down the mip chain. */
const ANISOTROPY = 4

export function buildJerseyAtlas(): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = ATLAS
  canvas.height = ATLAS
  const ctx = canvas.getContext('2d')
  if (ctx != null) {
    ctx.clearRect(0, 0, ATLAS, ATLAS)
    // raw colour: white glyph mask; each instance colour tints it (theme highlight or team number)
    ctx.fillStyle = '#ffffff'
    ctx.font = '900 88px "Arial Narrow", Arial, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const cell = ATLAS / CELLS
    for (let n = 0; n < 100; n += 1) {
      const col = n % CELLS
      const row = Math.floor(n / CELLS)
      ctx.fillText(String(n), col * cell + cell / 2, row * cell + cell / 2 + 4, cell * 0.86)
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = ANISOTROPY
  texture.needsUpdate = true
  return texture
}

export function createNumberMaterial(atlas: CanvasTexture): Material {
  const material = new MeshBasicMaterial({
    map: atlas,
    transparent: true,
    alphaTest: 0.4,
    toneMapped: false,
  })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float aCell;
${TORSO_GLSL}
varying vec3 vNumberN;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec3 bent = normal;
poseTorso(transformed, bent);
vNumberN = mat3(modelMatrix) * mat3(instanceMatrix) * bent;`,
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
#ifdef USE_MAP
  float cellCol = mod(aCell, 10.0);
  float cellRow = floor(aCell / 10.0);
  vMapUv = vec2((cellCol + uv.x) / 10.0, 1.0 - (cellRow + 1.0 - uv.y) / 10.0);
#endif`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vNumberN;\n${LIGHT_GLSL}`)
      .replace(
        '#include <alphatest_fragment>',
        `#include <alphatest_fragment>
diffuseColor.rgb *= mix(vec3(1.0), sceneLight(normalize(vNumberN)), 0.6);`,
      )
  }
  return material
}

export function jerseyCells(jerseys: ArrayLike<number>): InstancedBufferAttribute {
  const values = new Float32Array(jerseys.length)
  for (let i = 0; i < jerseys.length; i += 1) values[i] = jerseys[i] ?? 0
  return new InstancedBufferAttribute(values, 1)
}
