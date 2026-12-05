/**
 * The Hudl export the coach opened in this tab, kept in memory so going from the import
 * screen to a game's chart page doesn't ask for the zip again. Nothing is stored: a reload
 * forgets it, and the chart page asks for the export once more.
 */
import type { ExportFile } from '../film/exportFiles'
import type { ReadExport } from '../film/hudlImport'

export interface OpenedExport {
  /** The saved game, or EXAMPLE_GAME in example mode. */
  filmId: string
  name: string
  files: ExportFile[]
  /** The read export, kept for example mode where there are no saved clips. */
  read: ReadExport | null
}

/** The chart page's game id when nothing is saved (no backend). */
export const EXAMPLE_GAME = 'example'

let current: OpenedExport | null = null

export function rememberExport(opened: OpenedExport): void {
  current = opened
}

export function openedExport(filmId: string): OpenedExport | null {
  return current?.filmId === filmId ? current : null
}
