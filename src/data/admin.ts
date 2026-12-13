import type { AdminStats } from '../admin/adminView'
import { supabase } from './supabase'

function client() {
  if (supabase == null) throw new Error('supabase is not configured')
  return supabase
}

/** True when the signed-in account may open /admin. The data itself is checked again on the server. */
export async function isAdmin(): Promise<boolean> {
  const { data, error } = await client().rpc('is_admin')
  if (error) throw new Error(error.message)
  return data === true
}

export class AdminError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** Everything the admin page shows. Stripe is read by the admin-stats function, never here. */
export async function getAdminStats(): Promise<AdminStats> {
  const { data, error } = await client().functions.invoke('admin-stats', { body: {} })
  if (error) {
    const context = (error as { context?: Response }).context
    const detail = context ? await context.json().catch(() => null) : null
    throw new AdminError(
      context?.status ?? 500,
      (detail as { error?: string } | null)?.error ?? error.message,
    )
  }
  return data as AdminStats
}
