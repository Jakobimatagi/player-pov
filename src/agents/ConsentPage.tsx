import { useEffect, useState, useSyncExternalStore } from 'react'
import { Navigate, useLocation, useSearchParams } from 'react-router'
import { AuthScreen } from '../auth/AuthScreen'
import { getAuthSnap, startAuth, subscribeAuth } from '../auth/session'
import {
  answerAgentRequest,
  getAgentRequest,
  hasAgentSeat,
  type AgentRequest,
} from '../data/agents'
import { supabase } from '../data/supabase'
import { AGENT_CAN, AGENT_CANNOT, NO_SEAT, returnPlace, safeRedirect } from './agentsView'

const EXPIRED = 'This request has run out. Go back to your agent and connect again.'

/** /oauth/consent: where a coach lets their agent in, or doesn't. Supabase Auth sends them here. */
export function ConsentPage() {
  const snap = useSyncExternalStore(subscribeAuth, getAuthSnap, getAuthSnap)
  const { pathname, search } = useLocation()
  const [params] = useSearchParams()
  const id = params.get('authorization_id')
  const [request, setRequest] = useState<AgentRequest | null>(null)
  const [seat, setSeat] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const userId = snap.session?.user.id ?? null
  const { teamId } = snap
  const coach = snap.membershipLoaded && (snap.role === 'head_coach' || snap.role === 'coach')

  function leave(url: string) {
    const to = safeRedirect(url)
    if (to == null) setError('That agent gave an address we won’t open.')
    else window.location.assign(to)
  }

  useEffect(() => {
    startAuth()
  }, [])

  useEffect(() => {
    if (!coach || id == null || userId == null) return
    let live = true
    getAgentRequest(id).then(
      (answer) => {
        if (!live) return
        if ('redirect' in answer) leave(answer.redirect)
        else setRequest(answer.request)
      },
      () => {
        if (live) setError(EXPIRED)
      },
    )
    return () => {
      live = false
    }
  }, [coach, id, userId])

  useEffect(() => {
    if (!coach || teamId == null || userId == null) return
    let live = true
    hasAgentSeat(teamId, userId).then(
      (has) => {
        if (live) setSeat(has)
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [coach, teamId, userId])

  if (supabase == null) return <Message text="This preview has no account server yet." />
  if (id == null) return <Message text={EXPIRED} />
  if (snap.ready && snap.session == null) {
    return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />
  }
  if (!snap.ready || !snap.membershipLoaded) return <p className="loading-line">Loading…</p>
  if (!coach) return <Message text="Only coaches can connect an agent." />
  if (error != null) return <Message text={error} />
  if (request == null) return <p className="loading-line">Loading…</p>

  async function answer(allow: boolean) {
    if (id == null) return
    setBusy(true)
    try {
      leave(await answerAgentRequest(id, allow))
    } catch {
      setError(EXPIRED)
    }
  }

  return (
    <ConsentCard
      request={request}
      seat={seat}
      busy={busy}
      onAnswer={(allow) => void answer(allow)}
    />
  )
}

function Message({ text }: { text: string }) {
  return (
    <AuthScreen>
      <h1>Connect an agent</h1>
      <p role="alert">{text}</p>
      <a className="auth-textlink" href="/">
        Go to Scheme HQ
      </a>
    </AuthScreen>
  )
}

export function ConsentCard({
  request,
  seat,
  busy,
  onAnswer,
}: {
  request: AgentRequest
  /** Null while it loads. */
  seat: boolean | null
  busy: boolean
  onAnswer: (allow: boolean) => void
}) {
  const place = returnPlace(request.redirectUri)
  return (
    <AuthScreen>
      <h1>Let “{request.name}” use Scheme HQ as you?</h1>
      <p>
        Your access goes to <strong>{place.host}</strong>. The agent picked its own name, so check
        that this is the app you just came from.
      </p>
      {place.local ? (
        <p>Only allow this if you started it yourself, on this computer, a moment ago.</p>
      ) : null}
      <p>It can:</p>
      <ul className="list-disc pl-5">
        {AGENT_CAN.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="mt-3">It can’t:</p>
      <ul className="list-disc pl-5">
        {AGENT_CANNOT.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {seat === false ? (
        <p className="auth-note mt-3" role="status">
          {NO_SEAT}
        </p>
      ) : null}
      <button type="button" className="auth-submit" disabled={busy} onClick={() => onAnswer(true)}>
        Allow
      </button>
      <button
        type="button"
        className="auth-textlink"
        disabled={busy}
        onClick={() => onAnswer(false)}
      >
        Don’t allow
      </button>
      <p className="mt-2 text-sm text-muted-foreground">
        Logged in as {request.email}. Turn an agent off any time under Team, then Agents.
      </p>
    </AuthScreen>
  )
}
