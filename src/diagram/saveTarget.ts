import type { StaffSide } from '../data/database.types'
import { breadcrumb, effectiveSide, liveFolders, type Folder } from '../playbook/folders'

/** A playbook a drawing can be saved into, named by its path ("Offense / Red zone"). */
export interface DrawTarget {
  id: string
  label: string
}

/**
 * Where a drawing made outside any playbook can go: our own books (not scouted opponents),
 * not archived, on a side the coach can edit. Sorted by path.
 */
export function drawTargets(
  folders: readonly Folder[],
  canEdit: (side: StaffSide | null) => boolean,
): DrawTarget[] {
  const live = liveFolders(folders)
  return live
    .filter((folder) => folder.kind === 'playbook' && canEdit(effectiveSide(live, folder.id)))
    .map((folder) => ({
      id: folder.id,
      label: breadcrumb(live, folder.id)
        .map((item) => item.name)
        .join(' / '),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
}
