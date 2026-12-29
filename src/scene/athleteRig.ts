import {
  InstancedBufferAttribute,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  type BufferGeometry,
} from 'three'
import { BONE, JOINT } from './athleteMesh'
import { POSE_SIZE } from './playerPose'

/** Five vec4 per player, in one buffer: body, left leg, right leg, left arm, right arm. */
export interface PoseBuffer {
  data: Float32Array
  buffer: InstancedInterleavedBuffer
}

export function createPoseBuffer(count: number): PoseBuffer {
  const data = new Float32Array(count * POSE_SIZE)
  const buffer = new InstancedInterleavedBuffer(data, POSE_SIZE, 1)
  return { data, buffer }
}

const NAMES = ['aBody', 'aLegL', 'aLegR', 'aArmL', 'aArmR'] as const

export function attachPose(geometry: BufferGeometry, pose: PoseBuffer): void {
  NAMES.forEach((name, i) => {
    geometry.setAttribute(name, new InterleavedBufferAttribute(pose.buffer, 4, i * 4))
  })
}

export function createFade(count: number): InstancedBufferAttribute {
  return new InstancedBufferAttribute(new Float32Array(count).fill(1), 1)
}

const f = (n: number) => n.toFixed(4)
const v3 = (x: number, y: number, z: number) => `vec3(${f(x)}, ${f(y)}, ${f(z)})`

/** Turns a point and its normal with the torso: jersey, numbers and everything hung on it. */
export const TORSO_GLSL = `
attribute vec4 aBody;
vec3 turnZ(vec3 v, float a) {
  float c = cos(a); float s = sin(a);
  return vec3(c * v.x - s * v.y, s * v.x + c * v.y, v.z);
}
vec3 turnX(vec3 v, float a) {
  float c = cos(a); float s = sin(a);
  return vec3(v.x, c * v.y - s * v.z, s * v.y + c * v.z);
}
vec3 turnY(vec3 v, float a) {
  float c = cos(a); float s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}
void poseTorso(inout vec3 p, inout vec3 n) {
  vec3 waist = ${v3(0, JOINT.waist, 0)};
  p = turnZ(turnX(p - waist, aBody.y), -aBody.x) + waist;
  n = turnZ(turnX(n, aBody.y), -aBody.x);
  p.y += aBody.z;
}
`

/**
 * The whole rig. aBody: lean, roll, height, nod. aLeg: thigh, spread, knee, foot pitch.
 * aArm: shoulder, spread, elbow, forearm turned in. Radians and yards.
 */
export const RIG_GLSL = `
attribute vec3 aInfo;
attribute vec4 aLegL;
attribute vec4 aLegR;
attribute vec4 aArmL;
attribute vec4 aArmR;
${TORSO_GLSL}
void poseBone(inout vec3 p, inout vec3 n) {
  float bone = aInfo.x;
  if (bone < ${BONE.head - 0.5}) {
    poseTorso(p, n);
  } else if (bone < ${BONE.hips - 0.5}) {
    vec3 neck = ${v3(0, JOINT.neck, 0)};
    p = turnZ(p - neck, aBody.w) + neck;
    n = turnZ(n, aBody.w);
    poseTorso(p, n);
  } else if (bone < ${BONE.thighL - 0.5}) {
    vec3 seat = ${v3(0, JOINT.hipY, 0)};
    p = turnZ(p - seat, -aBody.x * 0.45) + seat;
    n = turnZ(n, -aBody.x * 0.45);
    p.y += aBody.z;
  } else if (bone < ${BONE.armL - 0.5}) {
    bool left = bone < ${BONE.thighR - 0.5};
    float side = left ? -1.0 : 1.0;
    vec4 leg = left ? aLegL : aLegR;
    float joint = left ? bone - ${BONE.thighL}.0 : bone - ${BONE.thighR}.0;
    vec3 hip = vec3(0.0, ${f(JOINT.hipY)}, ${f(JOINT.hipZ)} * side);
    vec3 knee = vec3(0.0, ${f(JOINT.kneeY)}, hip.z);
    vec3 ankle = vec3(0.0, ${f(JOINT.ankleY)}, hip.z);
    if (joint > 1.5) {
      float turn = leg.w - (leg.x - leg.z);
      p = turnZ(p - ankle, turn) + ankle;
      n = turnZ(n, turn);
    }
    if (joint > 0.5) {
      p = turnZ(p - knee, -leg.z) + knee;
      n = turnZ(n, -leg.z);
    }
    p = turnZ(p - hip, leg.x);
    n = turnZ(n, leg.x);
    p = turnX(p, -leg.y * side) + hip;
    n = turnX(n, -leg.y * side);
    p.y += aBody.z;
  } else {
    bool left = bone < ${BONE.armR - 0.5};
    float side = left ? -1.0 : 1.0;
    vec4 arm = left ? aArmL : aArmR;
    float joint = left ? bone - ${BONE.armL}.0 : bone - ${BONE.armR}.0;
    vec3 shoulder = vec3(0.0, ${f(JOINT.shoulderY)}, ${f(JOINT.shoulderZ)} * side);
    vec3 elbow = vec3(0.0, ${f(JOINT.elbowY)}, shoulder.z);
    if (joint > 0.5) {
      p = turnY(turnZ(p - elbow, arm.z), arm.w * side) + elbow;
      n = turnY(turnZ(n, arm.z), arm.w * side);
    }
    p = turnZ(turnX(p - shoulder, -arm.y * side), arm.x) + shoulder;
    n = turnZ(turnX(n, -arm.y * side), arm.x);
    poseTorso(p, n);
  }
}
`
