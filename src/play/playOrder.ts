import type { PlayRow } from '../data/plays'

/**
 * The list a play was opened from, so Next play and Previous play follow the folder, search
 * or homework the viewer came from. Kept for the tab: a reload keeps it, a new tab does not.
 */
export interface OrderedPlay {
  id: string
  name: string
}

export interface PlayOrder {
  /** What the list is, such as the folder's name. */
  label: string
  plays: OrderedPlay[]
}

const KEY = 'pov.playOrder'
/** A list this long is the whole library, not something anyone steps through. */
const MAX = 500

let memory: PlayOrder | null = null

function store(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null
  } catch {
    return null
  }
}

export function rememberPlayOrder(label: string, plays: readonly OrderedPlay[]): void {
  memory = { label, plays: plays.slice(0, MAX).map(({ id, name }) => ({ id, name })) }
  try {
    store()?.setItem(KEY, JSON.stringify(memory))
  } catch {
    // Storage full or off: the list still lasts until a reload.
  }
}

function parse(raw: string | null): PlayOrder | null {
  if (raw == null) return null
  try {
    const value = JSON.parse(raw) as Partial<PlayOrder> | null
    if (value == null || typeof value.label !== 'string' || !Array.isArray(value.plays)) return null
    const plays = value.plays.filter(
      (play): play is OrderedPlay => typeof play?.id === 'string' && typeof play.name === 'string',
    )
    return { label: value.label, plays }
  } catch {
    return null
  }
}

/** The remembered list, if this play is in it. */
export function playOrderFor(playId: string): PlayOrder | null {
  memory ??= parse(store()?.getItem(KEY) ?? null)
  return memory?.plays.some((play) => play.id === playId) ? memory : null
}

export function forgetPlayOrder(): void {
  memory = null
  try {
    store()?.removeItem(KEY)
  } catch {
    // Nothing to forget.
  }
}

export interface PlayStep {
  play: OrderedPlay
  /** 1-based place in the list. */
  at: number
  of: number
}

/** The play `dir` places along, or null at either end. */
export function stepPlay(order: PlayOrder | null, playId: string, dir: 1 | -1): PlayStep | null {
  if (order == null) return null
  const at = order.plays.findIndex((play) => play.id === playId)
  const play = at < 0 ? undefined : order.plays[at + dir]
  return play == null ? null : { play, at: at + dir + 1, of: order.plays.length }
}

/** The list for a play opened from a bare link: its own side of the book, by name. */
export function orderFromRows(rows: readonly PlayRow[], playId: string): PlayOrder {
  const side = rows.find((row) => row.id === playId)?.side
  return {
    label: 'All plays',
    plays: rows
      .filter((row) => side == null || row.side === side)
      .map((row) => ({ id: row.id, name: row.name })),
  }
}
