import { publishedBall } from './framePose'
import type { PoseInput } from './playerPose'

/** True this frame when a hand-run player has changed what happens to the ball. */
export const ballChange = { on: false }

/**
 * Arms for a play that a hand-run player has changed: whoever really has the ball holds it,
 * and no one hugs or throws a ball that he does not have.
 */
export function holdBall(index: number, hands: PoseInput): void {
  if (!ballChange.on) return
  const has = publishedBall.carrierIndex === index
  hands.carry = has ? 1 : 0
  if (!has && hands.throwing < 1) hands.throwing = -1
}
