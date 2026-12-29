/**
 * One sun for the whole scene, worked out in the materials' own shaders. There are no three.js
 * lights and no shadow map, so a phone pays for one dot product per pixel.
 */

/** Toward the sun. It sits behind the broadcast camera and the offense. Unit length. */
export const SUN: readonly [number, number, number] = [-0.4527, 0.7847, 0.4226]

const f = (n: number) => n.toFixed(4)

export const LIGHT_GLSL = `
const vec3 SUN_DIR = vec3(${f(SUN[0])}, ${f(SUN[1])}, ${f(SUN[2])});
vec3 sceneLight(vec3 n) {
  float sun = max(dot(n, SUN_DIR), 0.0);
  float sky = 0.5 + 0.5 * n.y;
  return vec3(0.40, 0.43, 0.48) * (0.62 + 0.62 * sky) + vec3(0.86, 0.82, 0.74) * sun;
}
float sceneGloss(vec3 n, vec3 toEye, float power) {
  return pow(max(dot(n, normalize(SUN_DIR + toEye)), 0.0), power);
}
`
