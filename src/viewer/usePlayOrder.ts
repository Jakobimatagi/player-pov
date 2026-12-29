import { useCallback, useEffect, useRef } from 'react'
import { listPlays } from '../data/plays'
import { supabase } from '../data/supabase'
import { orderFromRows, playOrderFor, stepPlay, type PlayOrder } from '../play/playOrder'

/**
 * Next and previous play for the viewer. The list it was opened from comes first. A play
 * opened from a bare link steps through its side of the team's plays, which are only ever the
 * ones the viewer may see.
 */
export function usePlayOrder(playId: string | null, teamId: string | null) {
  const fallback = useRef<{ teamId: string; order: PlayOrder } | null>(null)

  useEffect(() => {
    if (playId == null || teamId == null || supabase == null) return
    if (playOrderFor(playId) != null || fallback.current?.teamId === teamId) return
    let dead = false
    listPlays(teamId).then(
      (rows) => {
        if (!dead) fallback.current = { teamId, order: orderFromRows(rows, playId) }
      },
      () => undefined,
    )
    return () => {
      dead = true
    }
  }, [playId, teamId])

  return useCallback(
    (dir: 1 | -1) =>
      playId == null
        ? null
        : stepPlay(playOrderFor(playId) ?? fallback.current?.order ?? null, playId, dir),
    [playId],
  )
}
