/**
 * Hand a charted play's Clean diagram to the play drawing page: stashed on this device under a
 * one-time key, then added to the open script as a new play when the page opens with
 * `?import=<key>`. The stash is read once and removed.
 */
import { parseScript, type Store } from './script'
import type { Diagram } from './types'

const PREFIX = 'scheme-hq:diagram-import:'

type ImportStore = Store & Pick<Storage, 'removeItem'>

export function stashImport(
  name: string,
  diagram: Diagram,
  store: ImportStore | null,
): string | null {
  if (!store) return null
  const key = Math.random().toString(36).slice(2, 10)
  try {
    store.setItem(
      PREFIX + key,
      JSON.stringify({ plays: [{ id: 'play-1', name, diagram }], index: 0 }),
    )
    return key
  } catch {
    return null
  }
}

/** The stashed play, or null when the key is unknown, already used or doesn't parse. */
export function takeImport(
  key: string,
  store: ImportStore | null,
): { name: string; diagram: Diagram } | null {
  if (!store || !/^[a-z0-9]{1,16}$/.test(key)) return null
  const raw = store.getItem(PREFIX + key)
  store.removeItem(PREFIX + key)
  if (raw == null) return null
  try {
    const script = parseScript(JSON.parse(raw))
    const play = script?.plays[0]
    return play ? { name: play.name, diagram: play.diagram } : null
  } catch {
    return null
  }
}
