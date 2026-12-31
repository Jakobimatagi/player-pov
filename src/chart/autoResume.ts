/**
 * What "Chart every play" already did in a game, so it starts by itself when the clips are opened
 * and picks up with the plays it hasn't done. Finished charts are read back from `clip_tracks`.
 * Plays that stopped for a tap or were skipped as a kick have no row there, so this computer
 * remembers them. A chart that failed to save is in neither, and runs again.
 * Pure apart from the storage passed in.
 */
type Store = Pick<Storage, 'getItem' | 'setItem'>

export interface AutoOutcome {
  state: 'needs' | 'skipped'
  message: string
  /** For a skip: special teams, or no play at all (the coin toss, a break). */
  kind?: string
}

const key = (gameId: string) => `scheme-hq:auto-outcomes:${gameId}`

const isOutcome = (v: unknown): v is AutoOutcome => {
  if (v == null || typeof v !== 'object') return false
  const o = v as Partial<AutoOutcome>
  return (o.state === 'needs' || o.state === 'skipped') && typeof o.message === 'string'
}

export function readOutcomes(store: Store | null, gameId: string): Map<string, AutoOutcome> {
  try {
    const raw = store?.getItem(key(gameId))
    const saved: unknown = raw ? JSON.parse(raw) : {}
    if (saved == null || typeof saved !== 'object') return new Map()
    return new Map(Object.entries(saved).filter((e): e is [string, AutoOutcome] => isOutcome(e[1])))
  } catch {
    return new Map()
  }
}

export function rememberOutcome(
  store: Store | null,
  gameId: string,
  clipId: string,
  outcome: AutoOutcome,
): void {
  try {
    const all = readOutcomes(store, gameId).set(clipId, outcome)
    store?.setItem(key(gameId), JSON.stringify(Object.fromEntries(all)))
  } catch {
    // Private mode or storage full: the play just runs again next time.
  }
}

/** The plays to chart: not charted into a play yet, not done before, with a video. */
export function playsToStart<C extends { id: string; playId: string | null }>(
  clips: readonly C[],
  done: { has: (clipId: string) => boolean },
  hasVideo: (c: C) => boolean,
): C[] {
  return clips.filter((c) => c.playId == null && !done.has(c.id) && hasVideo(c))
}
