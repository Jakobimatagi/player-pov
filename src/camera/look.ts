/** POV free-look, relative to the attached player's facing. Radians. No per-frame allocation. */

export const LOOK_YAW_LIMIT = (100 * Math.PI) / 180
export const LOOK_PITCH_LIMIT = (35 * Math.PI) / 180

const YAW_PER_PX = (0.45 * Math.PI) / 180
const PITCH_PER_PX = (0.4 * Math.PI) / 180
const RELEASE_DELAY = 1
const EASE_TAU = 0.4

export const lookState = {
  yaw: 0,
  pitch: 0,
  /** Smoothed phone contribution while Look with phone is on. */
  gyroYaw: 0,
  gyroPitch: 0,
  /** Finger-drag added on top of the phone contribution. */
  dragYaw: 0,
  dragPitch: 0,
  /** Look with phone is driving the offset. */
  gyroOn: false,
  /** Phone samples are still catching the target. */
  gyroSettling: false,
  /** Disable eases back even when Hold look is on. */
  gyroEase: false,
  /** Next phone sample captures a new forward pose. */
  rebaselineGyro: false,
  /** Keep the offset instead of easing back to forward. */
  hold: false,
  dragging: false,
  /** A controller stick is turning the head, or its return is still easing. */
  stick: false,
  /** Set while a drag or the return-to-forward ease still needs frames. */
  armed: false,
  releasedAt: 0,
  /** Next POV step copies the look point when the eye is already there. Not an ease. */
  snap: false,
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Phone yaw/pitch plus the finger drag, clamped to the free-look limits. */
export function composeLook(gyroYaw: number, gyroPitch: number): void {
  lookState.gyroYaw = gyroYaw
  lookState.gyroPitch = gyroPitch
  lookState.yaw = clamp(gyroYaw + lookState.dragYaw, -LOOK_YAW_LIMIT, LOOK_YAW_LIMIT)
  lookState.pitch = clamp(gyroPitch + lookState.dragPitch, -LOOK_PITCH_LIMIT, LOOK_PITCH_LIMIT)
}

/** Drag right looks to the player's right. Drag up looks up. */
export function nudgeLook(dx: number, dy: number, now: number): void {
  lookState.dragging = true
  lookState.armed = true
  lookState.releasedAt = now
  if (lookState.gyroOn) {
    lookState.dragYaw = clamp(lookState.dragYaw - dx * YAW_PER_PX, -LOOK_YAW_LIMIT, LOOK_YAW_LIMIT)
    lookState.dragPitch = clamp(
      lookState.dragPitch - dy * PITCH_PER_PX,
      -LOOK_PITCH_LIMIT,
      LOOK_PITCH_LIMIT,
    )
    composeLook(lookState.gyroYaw, lookState.gyroPitch)
    return
  }
  lookState.yaw = clamp(lookState.yaw - dx * YAW_PER_PX, -LOOK_YAW_LIMIT, LOOK_YAW_LIMIT)
  lookState.pitch = clamp(lookState.pitch - dy * PITCH_PER_PX, -LOOK_PITCH_LIMIT, LOOK_PITCH_LIMIT)
}

/** How fast the head follows the stick, and how fast it comes back when the stick is let go. */
const STICK_TAU = 0.09
const STICK_BACK_TAU = 0.14
/** Head turn with Hold look on, where the stick moves the view and lets it stay. */
const STICK_RATE = (170 * Math.PI) / 180

/** Small pushes are for small looks. */
function finer(value: number): number {
  return Math.sign(value) * Math.abs(value) ** 1.35
}

/**
 * A controller stick, -1 to 1 each way: right looks to the player's right, up looks up. The
 * head goes as far round as the stick is pushed and comes back as the stick does. With Hold
 * look on, the stick turns the head at a speed and it stays where it is left. A finger on the
 * screen wins over the stick.
 */
export function stickLook(x: number, y: number, now: number, dt: number): void {
  if (lookState.dragging) {
    lookState.stick = false
    return
  }
  const pushed = x !== 0 || y !== 0
  if (!pushed && !lookState.stick) return
  let yaw = lookState.gyroOn ? lookState.dragYaw : lookState.yaw
  let pitch = lookState.gyroOn ? lookState.dragPitch : lookState.pitch
  if (lookState.hold) {
    yaw -= finer(x) * STICK_RATE * dt
    pitch += finer(y) * STICK_RATE * 0.5 * dt
    lookState.stick = pushed
  } else {
    const k = 1 - Math.exp(-dt / (pushed ? STICK_TAU : STICK_BACK_TAU))
    yaw += (-finer(x) * LOOK_YAW_LIMIT - yaw) * k
    pitch += (finer(y) * LOOK_PITCH_LIMIT - pitch) * k
    lookState.stick = pushed
    if (!pushed) {
      if (Math.abs(yaw) < 0.002 && Math.abs(pitch) < 0.002) {
        yaw = 0
        pitch = 0
      } else lookState.stick = true
    }
  }
  yaw = clamp(yaw, -LOOK_YAW_LIMIT, LOOK_YAW_LIMIT)
  pitch = clamp(pitch, -LOOK_PITCH_LIMIT, LOOK_PITCH_LIMIT)
  lookState.gyroEase = false
  lookState.releasedAt = now
  lookState.armed = yaw !== 0 || pitch !== 0
  if (lookState.gyroOn) {
    lookState.dragYaw = yaw
    lookState.dragPitch = pitch
    composeLook(lookState.gyroYaw, lookState.gyroPitch)
    return
  }
  lookState.yaw = yaw
  lookState.pitch = pitch
}

export function releaseLook(now: number): void {
  lookState.dragging = false
  lookState.releasedAt = now
  if (Math.abs(lookState.yaw) < 1e-4 && Math.abs(lookState.pitch) < 1e-4) {
    lookState.yaw = 0
    lookState.pitch = 0
    lookState.armed = false
  }
}

export function setHoldLook(hold: boolean, now: number): void {
  lookState.hold = hold
  if (hold) return
  lookState.releasedAt = now
  lookState.armed = Math.abs(lookState.yaw) > 1e-4 || Math.abs(lookState.pitch) > 1e-4
}

/** Start the return-to-forward ease on this frame, even if Hold look is on. */
export function armReturnToForward(now: number): void {
  lookState.dragging = false
  const offset = Math.abs(lookState.yaw) > 1e-4 || Math.abs(lookState.pitch) > 1e-4
  lookState.gyroEase = offset
  lookState.armed = offset
  lookState.releasedAt = now - RELEASE_DELAY
}

/** Zero the offset. Hold look is a preference and stays as it is. Does not arm an ease. */
export function resetLook(): void {
  lookState.yaw = 0
  lookState.pitch = 0
  lookState.gyroYaw = 0
  lookState.gyroPitch = 0
  lookState.dragYaw = 0
  lookState.dragPitch = 0
  lookState.gyroSettling = false
  lookState.gyroEase = false
  lookState.rebaselineGyro = true
  lookState.dragging = false
  lookState.stick = false
  lookState.armed = false
  lookState.releasedAt = 0
  lookState.snap = true
}

/** True while a drag, the phone smoothing, the 1 s pause, or the ease still needs frames. */
export function lookNeedsFrame(): boolean {
  if (lookState.dragging || lookState.stick) return true
  if (lookState.gyroOn) return lookState.gyroSettling
  if (!lookState.armed) return false
  if (lookState.gyroEase) return true
  return !lookState.hold
}

/** After 1 s idle, yaw and pitch ease back to forward unless Hold look is on. τ 0.4 s. */
export function easeLook(now: number, dt: number): void {
  if (lookState.gyroOn || lookState.dragging || lookState.stick || !lookState.armed) return
  if (lookState.hold && !lookState.gyroEase) return
  if (now - lookState.releasedAt < RELEASE_DELAY) return
  const k = 1 - Math.exp(-dt / EASE_TAU)
  lookState.yaw -= lookState.yaw * k
  lookState.pitch -= lookState.pitch * k
  if (Math.abs(lookState.yaw) < 0.002 && Math.abs(lookState.pitch) < 0.002) {
    lookState.yaw = 0
    lookState.pitch = 0
    lookState.armed = false
    lookState.gyroEase = false
    lookState.dragYaw = 0
    lookState.dragPitch = 0
  }
}
