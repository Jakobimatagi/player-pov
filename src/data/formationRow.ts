import { z } from 'zod'
import type { PresetSide, Spot } from '../diagram/presets'
import type { FormationTemplate } from '../diagram/templates'
import type { Json } from './database.types'

/** Reading a `formation_templates` row. No client here, so the agent connector can use it. */
const SpotSchema = z.object({
  slot: z.string(),
  dx: z.number(),
  dy: z.number(),
  label: z.string().optional(),
  color: z.enum(['white', 'black', 'red', 'blue', 'green', 'orange', 'purple']).optional(),
})

interface Row {
  id: string
  side: PresetSide
  name: string
  spots: Json
  archived_at: string | null
}

/** A row as a template, or null when its spots don't parse. */
export function templateFromRow(row: Row): FormationTemplate | null {
  const spots = z.array(SpotSchema).safeParse(row.spots)
  if (!spots.success) return null
  return {
    id: row.id,
    side: row.side,
    name: row.name,
    spots: spots.data as Spot[],
    archivedAt: row.archived_at,
  }
}
