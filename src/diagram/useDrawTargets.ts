import { useEffect, useState } from 'react'
import { canEditSide } from '../auth/sides'
import type { StaffSide, TeamRole } from '../data/database.types'
import { listFolders } from '../data/plays'
import { drawTargets, type DrawTarget } from './saveTarget'

export type DrawTargets =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; targets: DrawTarget[] }
  | { status: 'error' }

/**
 * The team's playbooks this coach can save a drawing into. Only looked up when `teamId` is
 * set, which the editor does for a drawing that isn't in a playbook yet.
 */
export function useDrawTargets(
  teamId: string | null,
  role: TeamRole | null,
  side: StaffSide | null,
  specialCoordinator: boolean,
): DrawTargets {
  const [found, setFound] = useState<{ key: string; result: DrawTargets } | null>(null)
  const key = `${teamId ?? ''}|${role ?? ''}|${side ?? ''}|${String(specialCoordinator)}`

  useEffect(() => {
    if (teamId == null) return
    let dead = false
    const canEdit = (bookSide: StaffSide | null) =>
      canEditSide(role, side, bookSide, specialCoordinator)
    listFolders(teamId)
      .then(({ folders }) => {
        if (!dead)
          setFound({ key, result: { status: 'ready', targets: drawTargets(folders, canEdit) } })
      })
      .catch(() => {
        if (!dead) setFound({ key, result: { status: 'error' } })
      })
    return () => {
      dead = true
    }
  }, [key, teamId, role, side, specialCoordinator])

  if (teamId == null) return { status: 'idle' }
  return found != null && found.key === key ? found.result : { status: 'loading' }
}
