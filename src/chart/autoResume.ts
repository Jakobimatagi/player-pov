/**
 * Which plays of a game "Chart every play" already went through on this computer, so it starts
 * by itself when the clips are opened and, if the page was closed partway, picks up with the
 * plays it hasn't done. The charts themselves save with each clip; this only remembers which
 * plays were tried. Pure apart from the storage passed in.
 */
type Store = Pick<Storage, 'getItem' | 'setItem'>

const key = (gameId: string) => `scheme-hq:auto-charted:${gameId}`

export function triedClips(store: Store | null, gameId: string): Set<string> {
  try {
    const raw = store?.getItem(key(gameId))
    const list: unknown = raw ? JSON.parse(raw) : []
    return new Set(
      Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [],
    )
  } catch {
    return new Set()
  }
}

export function markTried(store: Store | null, gameId: string, clipId: string): void {
  try {
    const set = triedClips(store, gameId)
    if (set.has(clipId)) return
    set.add(clipId)
    store?.setItem(key(gameId), JSON.stringify([...set]))
  } catch {
    // Private mode or storage full: it just starts over next time.
  }
}

/** The plays to chart by themselves: not charted into a play yet, not tried, with a video. */
export function playsToStart<C extends { id: string; playId: string | null }>(
  clips: readonly C[],
  tried: ReadonlySet<string>,
  hasVideo: (c: C) => boolean,
): C[] {
  return clips.filter((c) => c.playId == null && !tried.has(c.id) && hasVideo(c))
}
