import type { Session } from '@supabase/supabase-js'
import { supabase } from '../data/supabase'
import type { StaffSide, TeamRole } from '../data/database.types'

export const INACTIVITY_MS = 14 * 24 * 60 * 60 * 1000
export const LAST_ACTIVE_KEY = 'last_active'

export const LOGIN_ERROR = 'Email or password is incorrect'
export const CONFIRM_EMAIL = 'Confirm your email first'
/** After sign-up. Same text whether or not the address already has an account, so it reveals nothing. */
export const SIGNUP_SENT =
  'If this address is new to Scheme HQ, a confirmation link is on its way. If it already has an account, no email is sent: log in, or reset your password.'
export const FORGOT_SENT = 'If that email has an account, a link is on its way'
export const RESET_EXPIRED = 'This link has expired'
/** Why a fresh reset link can already be used up. Shown under RESET_EXPIRED. */
export const RESET_EXPIRED_HINT =
  'Some email apps open links to check them, which uses them up. Send a new one and open it from the email.'
export const SESSION_EXPIRED = 'Session expired, sign in again.'
export const SIGNED_OUT = "You're signed out."
export const INVITE_INVALID =
  'This invite is no longer valid. Ask your coach for a new one, or log in.'

export type HomeKind =
  'viewer' | 'loading' | 'login' | 'player' | 'staff' | 'create-team' | 'removed' | 'error'

export const HAD_TEAM_KEY = 'had_team'

export function inactivityExpired(lastActive: string | null, now: number): boolean {
  if (lastActive == null || lastActive === '') return false
  const then = Number(lastActive)
  if (!Number.isFinite(then)) return false
  return now - then > INACTIVITY_MS
}

/** Same-origin path only. Anything else becomes `/`. */
export function safeNext(raw: string | null): string {
  if (raw == null || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '/'
  return raw
}

export function mapLoginError(error: { code?: string; message?: string } | null): string {
  const code = error?.code ?? ''
  const message = (error?.message ?? '').toLowerCase()
  if (code === 'email_not_confirmed' || message.includes('not confirmed')) return CONFIRM_EMAIL
  return LOGIN_ERROR
}

export function passwordIssue(password: string, confirm: string): string | null {
  if (password.length < 10) return 'Use at least 10 characters'
  if (password !== confirm) return 'Passwords do not match'
  return null
}

/**
 * A reset link that carries its one-time token as token_hash. The token is used only when
 * the person presses Continue, so a mail scanner that opens the link does not use it up, and
 * the link works in any browser (no PKCE verifier needed).
 */
export function recoveryToken(search: string): string | null {
  const query = new URLSearchParams(search)
  const hash = query.get('token_hash') ?? ''
  return hash !== '' && query.get('type') === 'recovery' ? hash : null
}

export function linkExpired(search: string, hash: string): boolean {
  const query = new URLSearchParams(search)
  const fragment = new URLSearchParams(hash.replace(/^#/, ''))
  const code = query.get('error_code') ?? fragment.get('error_code') ?? ''
  const err = query.get('error') ?? fragment.get('error') ?? ''
  return code === 'otp_expired' || err === 'access_denied' || query.get('expired') === '1'
}

export function destination(input: {
  backend: boolean
  ready: boolean
  hasSession: boolean
  role: TeamRole | null
  membershipLoaded: boolean
  membershipError: boolean
  lostAccess?: boolean
}): HomeKind {
  if (!input.backend) return 'viewer'
  if (!input.ready || (input.hasSession && !input.membershipLoaded)) return 'loading'
  if (!input.hasSession) return 'login'
  if (input.membershipError) return 'error'
  if (input.role == null && input.lostAccess) return 'removed'
  if (input.role == null) return 'create-team'
  if (input.role === 'player') return 'player'
  return 'staff'
}

export type AuthSnap = {
  ready: boolean
  session: Session | null
  role: TeamRole | null
  teamId: string | null
  /** Coordinator side for a coach, or null. */
  side: StaffSide | null
  /** The team has a special teams coordinator (special teams stop being shared). */
  specialCoordinator: boolean
  membershipLoaded: boolean
  membershipError: boolean
  expired: boolean
}

const listeners = new Set<() => void>()
let snap: AuthSnap = {
  ready: supabase == null,
  session: null,
  role: null,
  teamId: null,
  side: null,
  specialCoordinator: false,
  membershipLoaded: supabase == null,
  membershipError: false,
  expired: false,
}
let started = false

function publish(next: AuthSnap): void {
  snap = next
  for (const listener of listeners) listener()
}

export function subscribeAuth(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getAuthSnap(): AuthSnap {
  return snap
}

async function loadRole(userId: string): Promise<{
  role: TeamRole | null
  teamId: string | null
  side: StaffSide | null
  specialCoordinator: boolean
  error: boolean
}> {
  const none = { role: null, teamId: null, side: null, specialCoordinator: false }
  if (supabase == null) return { ...none, error: false }
  const { data, error } = await supabase
    .from('memberships')
    .select('role, team_id, coordinates')
    .eq('user_id', userId)
    .limit(1)
  if (error) return { ...none, error: true }
  const role = data?.[0]?.role ?? null
  const teamId = data?.[0]?.team_id ?? null
  const side = data?.[0]?.coordinates ?? null
  if (role != null) localStorage.setItem(HAD_TEAM_KEY, userId)
  let specialCoordinator = false
  if (teamId != null && role != null && role !== 'player') {
    const { data: st } = await supabase
      .from('memberships')
      .select('user_id')
      .eq('team_id', teamId)
      .eq('coordinates', 'special')
      .limit(1)
    specialCoordinator = (st ?? []).length > 0
  }
  return { role, teamId, side, specialCoordinator, error: false }
}

async function applySession(session: Session | null, expired: boolean): Promise<void> {
  if (session == null) {
    publish({
      ready: true,
      session: null,
      role: null,
      teamId: null,
      side: null,
      specialCoordinator: false,
      membershipLoaded: true,
      membershipError: false,
      expired,
    })
    return
  }
  const membership = await loadRole(session.user.id)
  publish({
    ready: true,
    session,
    role: membership.role,
    teamId: membership.teamId,
    side: membership.side,
    specialCoordinator: membership.specialCoordinator,
    membershipLoaded: true,
    membershipError: membership.error,
    expired,
  })
}

/**
 * Adopt a session the caller just signed in with, and load its membership, before
 * navigating. Without this the next page can read the old signed-out snapshot (the
 * auth listener runs later) and bounce straight back to the login page.
 */
export async function adoptSession(session: Session): Promise<void> {
  localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()))
  await applySession(session, false)
}

export async function reloadMembership(): Promise<void> {
  if (supabase == null || snap.session == null) return
  await applySession(snap.session, false)
}

export function startAuth(): void {
  if (started || supabase == null) return
  started = true
  const client = supabase
  void client.auth.getSession().then(async ({ data }) => {
    const session = data.session
    if (session && inactivityExpired(localStorage.getItem(LAST_ACTIVE_KEY), Date.now())) {
      localStorage.removeItem(LAST_ACTIVE_KEY)
      await client.auth.signOut()
      await applySession(null, true)
      return
    }
    if (session) localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()))
    await applySession(session, false)
  })
  client.auth.onAuthStateChange((_event, session) => {
    void applySession(session, false)
  })
}

export function noteActivity(now = Date.now()): void {
  if (snap.session == null) return
  localStorage.setItem(LAST_ACTIVE_KEY, String(now))
}

export async function signOut(scope: 'local' | 'global'): Promise<void> {
  localStorage.removeItem(LAST_ACTIVE_KEY)
  await supabase?.auth.signOut({ scope })
  await applySession(null, false)
}
