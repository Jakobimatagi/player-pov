import type { Snap } from './engine'

/**
 * With the lines switched off, a defender still shows if he isn't a lineman, if he is coming
 * free, or if he is the one getting home in the last moments before the sack.
 */
export function shownWithoutLine(snap: Snap, d: Snap['defense'][number], k: number, t: number) {
  if (d.pos !== 'DL') return true
  if (d.role.kind === 'rush' && d.role.free) return true
  return k === snap.sacker && t > snap.pressureT - 0.6
}
