/** The parts of a Supabase user the account menu reads. */
export type NamedUser = {
  email?: string | null
  user_metadata?: Record<string, unknown> | null
}

/** The name the person gave at sign-up (user_metadata.display_name), or null. */
export function displayNameOf(user: NamedUser | null | undefined): string | null {
  const raw = user?.user_metadata?.['display_name']
  if (typeof raw !== 'string') return null
  const name = raw.trim()
  return name === '' ? null : name
}

/**
 * What the account menu shows. Pages pass the signed-in email; when they do and the person has
 * a display name, show that instead, so the initials match the name on the Members list.
 * Anything else a page passes (a demo name, "Player") is kept as is.
 */
export function accountName(name: string, user: NamedUser | null | undefined): string {
  if (user == null || user.email == null || name !== user.email) return name
  return displayNameOf(user) ?? name
}
