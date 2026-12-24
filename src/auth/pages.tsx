import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { supabase } from '../data/supabase'
import { AuthField, AuthScreen, LegalAgreement } from './AuthScreen'
import { useSignedInRedirect } from './useSignedInRedirect'
import {
  CONFIRM_EMAIL,
  SIGNUP_SENT,
  FORGOT_SENT,
  INVITE_INVALID,
  linkExpired,
  mapLoginError,
  passwordIssue,
  reloadMembership,
  RESET_EXPIRED,
  RESET_EXPIRED_HINT,
  recoveryToken,
  safeNext,
  SESSION_EXPIRED,
  SIGNED_OUT,
  adoptSession,
} from './session'

function originRedirect(path: string): string {
  return `${window.location.origin}${path}`
}

export function LoginPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const next = safeNext(params.get('next'))
  const banner = params.get('expired') === '1' ? SESSION_EXPIRED : null
  const signedOut = params.get('signedout') === '1'
  // Already signed in: go where they were headed instead of showing the form.
  const hold = useSignedInRedirect(next)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    if (supabase == null) {
      setError('This preview has no account server yet.')
      return
    }
    setPending(true)
    const { data, error: signError } = await supabase.auth.signInWithPassword({ email, password })
    if (signError) {
      setPending(false)
      setError(mapLoginError(signError))
      return
    }
    if (data.session != null) await adoptSession(data.session)
    setPending(false)
    navigate(next, { replace: true })
  }

  async function resend() {
    if (supabase == null || email === '') return
    await supabase.auth.resend({ type: 'signup', email })
  }

  if (hold) return <p className="loading-line">Loading…</p>

  return (
    <AuthScreen banner={banner ?? undefined} hint="Players need an invite from their coach.">
      <form onSubmit={onSubmit}>
        <h1>Log in</h1>
        {signedOut ? <p className="auth-note">{SIGNED_OUT}</p> : null}
        <AuthField label="Email">
          <input
            type="email"
            autoComplete="username"
            value={email}
            required
            onChange={(event) => setEmail(event.target.value)}
          />
        </AuthField>
        <AuthField label="Password">
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            required
            onChange={(event) => setPassword(event.target.value)}
          />
        </AuthField>
        {error ? (
          <p className="auth-error" role="alert">
            {error}{' '}
            {error === CONFIRM_EMAIL ? (
              <button type="button" className="auth-textlink" onClick={() => void resend()}>
                Resend confirmation
              </button>
            ) : null}
          </p>
        ) : null}
        <button className="auth-submit" type="submit" disabled={pending}>
          Log in
        </button>
        <Link className="auth-textlink" to="/forgot-password">
          Forgot password?
        </Link>
        <Link className="auth-textlink" to="/signup">
          Create a coach account
        </Link>
      </form>
    </AuthScreen>
  )
}

export function SignupPage() {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [coach, setCoach] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [pending, setPending] = useState(false)
  const hold = useSignedInRedirect('/')

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const issue = passwordIssue(password, password)
    if (issue) {
      setError(issue)
      return
    }
    if (supabase == null) {
      setError('This preview has no account server yet.')
      return
    }
    setPending(true)
    const { data, error: signError } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: originRedirect('/'),
        data: { display_name: name, coach },
      },
    })
    setPending(false)
    if (signError) {
      setError(signError.message)
      return
    }
    if (data.session == null) setSent(true)
  }

  async function resend() {
    if (supabase == null) return
    await supabase.auth.resend({ type: 'signup', email })
  }

  if (hold) return <p className="loading-line">Loading…</p>

  return (
    <AuthScreen hint="Players need an invite from their coach.">
      {sent ? (
        <div>
          <h1>Check your email</h1>
          <p className="auth-note">
            Sent to <strong>{email}</strong>. {SIGNUP_SENT}
          </p>
          <button type="button" className="auth-submit" onClick={() => void resend()}>
            Resend confirmation
          </button>
          <Link className="auth-textlink" to="/login">
            Log in
          </Link>
          <Link className="auth-textlink" to="/forgot-password">
            Forgot password?
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit}>
          <h1>Create account</h1>
          <AuthField label="Name">
            <input value={name} required onChange={(event) => setName(event.target.value)} />
          </AuthField>
          <AuthField label="Email">
            <input
              type="email"
              autoComplete="username"
              value={email}
              required
              onChange={(event) => setEmail(event.target.value)}
            />
          </AuthField>
          <AuthField label="Password">
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              required
              onChange={(event) => setPassword(event.target.value)}
            />
          </AuthField>
          <label className="auth-check">
            <input
              type="checkbox"
              checked={coach}
              onChange={(event) => setCoach(event.target.checked)}
            />
            <span>I&apos;m a coach creating a team</span>
          </label>
          {error ? (
            <p className="auth-error" role="alert">
              {error}
            </p>
          ) : null}
          <LegalAgreement action="creating an account" />
          <button className="auth-submit" type="submit" disabled={pending}>
            Create account
          </button>
          <Link className="auth-textlink" to="/login">
            Log in
          </Link>
        </form>
      )}
    </AuthScreen>
  )
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [pending, setPending] = useState(false)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setPending(true)
    if (supabase != null) {
      await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: originRedirect('/reset-password'),
      })
    }
    setPending(false)
    setSent(true)
  }

  return (
    <AuthScreen>
      {sent ? (
        <p className="auth-note" role="status">
          {FORGOT_SENT}
        </p>
      ) : (
        <form onSubmit={onSubmit}>
          <h1>Forgot password</h1>
          <AuthField label="Email">
            <input
              type="email"
              autoComplete="username"
              value={email}
              required
              onChange={(event) => setEmail(event.target.value)}
            />
          </AuthField>
          <button className="auth-submit" type="submit" disabled={pending}>
            Send link
          </button>
          <Link className="auth-textlink" to="/login">
            Log in
          </Link>
        </form>
      )}
    </AuthScreen>
  )
}

export function ResetPasswordPage() {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [token, setToken] = useState(() => recoveryToken(window.location.search))
  const [tokenFailed, setTokenFailed] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const expired = tokenFailed || linkExpired(window.location.search, window.location.hash)

  async function continueReset() {
    if (supabase == null || token == null) return
    setVerifying(true)
    const { error: verifyError } = await supabase.auth.verifyOtp({
      token_hash: token,
      type: 'recovery',
    })
    setVerifying(false)
    window.history.replaceState(null, '', window.location.pathname)
    if (verifyError) {
      setTokenFailed(true)
      return
    }
    setToken(null)
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const issue = passwordIssue(password, confirm)
    if (issue) {
      setError(issue)
      return
    }
    if (supabase == null) {
      setError('This preview has no account server yet.')
      return
    }
    const { error: updateError } = await supabase.auth.updateUser({ password })
    if (updateError) {
      setError(RESET_EXPIRED)
      return
    }
    setDone(true)
  }

  if (expired) {
    return (
      <AuthScreen>
        <h1>Reset password</h1>
        <p className="auth-error" role="alert">
          {RESET_EXPIRED}
        </p>
        <p className="auth-note">{RESET_EXPIRED_HINT}</p>
        <Link className="auth-submit auth-submit-link" to="/forgot-password">
          Send a new one
        </Link>
      </AuthScreen>
    )
  }

  if (token != null) {
    return (
      <AuthScreen>
        <h1>Reset password</h1>
        <p className="auth-note">Continue to choose a new password.</p>
        <button
          type="button"
          className="auth-submit"
          disabled={verifying}
          onClick={() => void continueReset()}
        >
          Continue
        </button>
      </AuthScreen>
    )
  }

  return (
    <AuthScreen>
      {done ? (
        <p className="auth-note">Password updated. You can log in.</p>
      ) : (
        <form onSubmit={onSubmit}>
          <h1>Reset password</h1>
          <div className="auth-pair">
            <AuthField label="New password">
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                required
                onChange={(event) => setPassword(event.target.value)}
              />
            </AuthField>
            <AuthField label="Confirm password">
              <input
                type="password"
                autoComplete="new-password"
                value={confirm}
                required
                onChange={(event) => setConfirm(event.target.value)}
              />
            </AuthField>
          </div>
          {error ? (
            <p className="auth-error" role="alert">
              {error}
            </p>
          ) : null}
          <button className="auth-submit" type="submit">
            Save password
          </button>
        </form>
      )}
    </AuthScreen>
  )
}

export function AcceptInvitePage() {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const invalid = linkExpired(window.location.search, window.location.hash)
  const email = 'invited player'

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const issue = passwordIssue(password, confirm)
    if (issue) {
      setError(issue)
      return
    }
    if (supabase == null) {
      setError('This preview has no account server yet.')
      return
    }
    const { data, error: updateError } = await supabase.auth.updateUser({ password })
    if (updateError) {
      setError(INVITE_INVALID)
      return
    }
    const inviteId = params.get('invite') ?? data.user?.user_metadata?.['invite_id']
    if (typeof inviteId === 'string' && inviteId !== '') {
      const { data: status } = await supabase.rpc('invite_status', { p_invite: inviteId })
      if (status === 'invalid') {
        setError(INVITE_INVALID)
        return
      }
      const { error: acceptError } = await supabase.rpc('accept_invite', { p_invite_id: inviteId })
      if (acceptError) {
        setError(
          acceptError.message.includes('no longer valid') ? INVITE_INVALID : acceptError.message,
        )
        return
      }
    }
    await reloadMembership()
    setDone(true)
    navigate('/')
  }

  if (invalid) {
    return (
      <AuthScreen>
        <h1>Accept invite</h1>
        <p className="auth-error" role="alert">
          {INVITE_INVALID}
        </p>
        <Link className="auth-textlink" to="/login">
          Log in
        </Link>
      </AuthScreen>
    )
  }

  return (
    <AuthScreen banner="You're invited">
      {done ? (
        <p className="auth-note">Account ready.</p>
      ) : (
        <form onSubmit={onSubmit}>
          <h1>Create account</h1>
          <p className="auth-readonly">{email}</p>
          <div className="auth-pair">
            <AuthField label="Password">
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                required
                onChange={(event) => setPassword(event.target.value)}
              />
            </AuthField>
            <AuthField label="Confirm password">
              <input
                type="password"
                autoComplete="new-password"
                value={confirm}
                required
                onChange={(event) => setConfirm(event.target.value)}
              />
            </AuthField>
          </div>
          {error ? (
            <p className="auth-error" role="alert">
              {error}
            </p>
          ) : null}
          <LegalAgreement action="creating an account" />
          <button className="auth-submit" type="submit">
            Create account
          </button>
        </form>
      )}
    </AuthScreen>
  )
}
