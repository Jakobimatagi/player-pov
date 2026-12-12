import type { TeamRole } from '../data/database.types'

/** The roles an invite can carry. Only a player invite needs the consent statement. */
export function inviteNeedsConsent(role: string): boolean {
  return role === 'player'
}

/** Loose check: something@something.tld. The server has the final say. */
export function looksLikeEmail(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim())
}

/** What still stops this invite from going out, or null when it can be sent. */
export function inviteProblem(invite: {
  name: string
  email: string
  role: string
  consent: boolean
}): string | null {
  if (invite.name.trim() === '') return 'Enter a name'
  if (invite.email.trim() === '') return 'Enter an email address'
  if (!looksLikeEmail(invite.email)) return 'Check the email address'
  if (inviteNeedsConsent(invite.role) && !invite.consent) {
    return 'Confirm consent to invite a player'
  }
  return null
}

interface MemberRow {
  name: string
  roleCode: TeamRole
  status: 'Active' | 'Pending' | 'Removed'
}

/**
 * Why this member can't be removed, or null when they can. A team always keeps one head coach
 * (the server refuses too); this says so before the button is pressed.
 */
export function removeBlocked(
  row: MemberRow,
  rows: readonly MemberRow[],
  self: boolean,
): string | null {
  if (row.roleCode !== 'head_coach' || row.status !== 'Active') return null
  const heads = rows.filter((item) => item.roleCode === 'head_coach' && item.status === 'Active')
  if (heads.length > 1) return null
  return self
    ? 'You are the only head coach, so you can’t be removed. Invite another head coach first.'
    : `${row.name} is the only head coach. Invite another head coach first.`
}
