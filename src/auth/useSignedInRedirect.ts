import { useEffect, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router'
import { getAuthSnap, subscribeAuth } from './session'

/**
 * Sends a signed-in visitor on to `to` (the login and sign-up pages). Returns true while the
 * session is still being read or the visitor is signed in, so the page shows a loading line
 * instead of flashing its form.
 */
export function useSignedInRedirect(to: string): boolean {
  const snap = useSyncExternalStore(subscribeAuth, getAuthSnap, getAuthSnap)
  const navigate = useNavigate()
  const signedIn = snap.ready && snap.session != null
  useEffect(() => {
    if (signedIn) navigate(to, { replace: true })
  }, [signedIn, to, navigate])
  return !snap.ready || signedIn
}
