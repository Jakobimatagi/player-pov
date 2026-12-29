import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useSyncExternalStore } from 'react'
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router'
import { App } from '../App'
import {
  destination,
  getAuthSnap,
  HAD_TEAM_KEY,
  noteActivity,
  reloadMembership,
  safeNext,
  startAuth,
  subscribeAuth,
} from '../auth/session'
import { supabase } from '../data/supabase'
import { PAD_INPUT } from '../input/padHub'
import { CoachLayout } from './CoachLayout'
import { CoachHome } from './CoachHome'
import { PlayerHome } from './PlayerHome'
import { usePageTitle } from './pageTitle'

function useAuth() {
  return useSyncExternalStore(subscribeAuth, getAuthSnap, getAuthSnap)
}

export function SessionLayout() {
  const snap = useAuth()
  const location = useLocation()
  usePageTitle()
  useEffect(() => {
    startAuth()
    const mark = () => noteActivity()
    window.addEventListener('pointerdown', mark)
    window.addEventListener('keydown', mark)
    window.addEventListener(PAD_INPUT, mark)
    return () => {
      window.removeEventListener('pointerdown', mark)
      window.removeEventListener('keydown', mark)
      window.removeEventListener(PAD_INPUT, mark)
    }
  }, [])
  useEffect(() => {
    void reloadMembership()
  }, [location.pathname])
  if (snap.expired && location.pathname !== '/login') {
    return <Navigate to="/login?expired=1" replace />
  }
  return <Outlet />
}

function Shell({ title, children }: { title: string; children: ReactNode }) {
  const snap = useAuth()
  const name = snap.session?.user.email ?? 'Account'
  return (
    <CoachLayout title={title} account={name} nav={false}>
      {children}
    </CoachLayout>
  )
}

export function HomePage() {
  const snap = useAuth()
  const location = useLocation()
  const lostAccess =
    snap.session != null && localStorage.getItem(HAD_TEAM_KEY) === snap.session.user.id
  const kind = destination({
    backend: supabase != null,
    ready: snap.ready,
    hasSession: snap.session != null,
    role: snap.role,
    membershipLoaded: snap.membershipLoaded,
    membershipError: snap.membershipError,
    lostAccess,
  })
  // No backend: /?home=coach shows Coach Home with demo scout tasks.
  if (kind === 'viewer' && new URLSearchParams(location.search).get('home') === 'coach') {
    return <CoachHome name="Coach Diaz" demo />
  }
  // No backend: /?home=player shows Player Home with demo plays and homework.
  if (kind === 'viewer' && new URLSearchParams(location.search).get('home') === 'player') {
    return (
      <PlayerHome
        name="Jalen Ortiz"
        teamId={null}
        userId={null}
        initial={[{ id: 'demo', name: 'Trips Flood', side: 'offense', slot: 'h' }]}
      />
    )
  }
  if (kind === 'viewer') return <App />
  if (kind === 'loading') return <p className="loading-line">Loading…</p>
  if (kind === 'login') return <Navigate to={`/login?next=${encodeURIComponent('/')}`} replace />
  if (kind === 'error') {
    return (
      <Shell title="Team">
        <p>Couldn&apos;t load your team.</p>
      </Shell>
    )
  }
  if (kind === 'removed') {
    return (
      <Shell title="Team">
        <p>You no longer have access to this team</p>
      </Shell>
    )
  }
  if (kind === 'player') {
    return (
      <PlayerHome
        name={snap.session?.user.email ?? 'Account'}
        teamId={snap.teamId}
        userId={snap.session?.user.id ?? null}
      />
    )
  }
  if (kind === 'staff') {
    return <CoachHome name={snap.session?.user.email ?? 'Account'} />
  }
  return <CreateTeamPage />
}

export function CreateTeamPage() {
  const [note, setNote] = useState<string | null>(null)
  const navigate = useNavigate()

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (supabase == null) return
    const form = new FormData(event.currentTarget)
    const { error } = await supabase.rpc('create_team', {
      p_name: String(form.get('name') ?? ''),
      p_school: String(form.get('school') ?? ''),
      p_season: String(form.get('season') ?? ''),
      p_hash_rule: String(form.get('hash') ?? 'NFHS'),
      p_season_ends_on: String(form.get('ends') ?? '2026-11-30'),
    })
    if (error) {
      setNote(error.message)
      return
    }
    await reloadMembership()
    navigate('/team')
  }

  return (
    <Shell title="Create team">
      <p>Ask your coach for an invite</p>
      <form className="auth-card stack-form" onSubmit={onSubmit}>
        <label className="auth-field">
          <span>Team name</span>
          <input name="name" required />
        </label>
        <label className="auth-field">
          <span>School</span>
          <input name="school" />
        </label>
        <label className="auth-field">
          <span>Season</span>
          <input name="season" placeholder="2026" />
        </label>
        <label className="auth-field">
          <span>Hash rule</span>
          <select name="hash" defaultValue="NFHS">
            <option>NFHS</option>
            <option>NCAA</option>
          </select>
        </label>
        <label className="auth-field">
          <span>Season ends</span>
          <input name="ends" type="date" defaultValue="2026-11-30" required />
        </label>
        <button className="auth-submit" type="submit">
          Create team
        </button>
        {note ? <p className="auth-note">{note}</p> : null}
      </form>
    </Shell>
  )
}

export function WatchPage() {
  const snap = useAuth()
  const location = useLocation()
  const lostAccess =
    snap.session != null && localStorage.getItem(HAD_TEAM_KEY) === snap.session.user.id
  const kind = destination({
    backend: supabase != null,
    ready: snap.ready,
    hasSession: snap.session != null,
    role: snap.role,
    membershipLoaded: true,
    membershipError: false,
    lostAccess,
  })
  if (kind === 'loading') return <p className="loading-line">Loading…</p>
  if (kind === 'removed') {
    return (
      <Shell title="Team">
        <p>You no longer have access to this team</p>
      </Shell>
    )
  }
  if (kind === 'login') {
    const next = safeNext(`${location.pathname}${location.search}`)
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />
  }
  return <App />
}
