import { isRouteErrorResponse, Link, useRouteError } from 'react-router'
import { AuthScreen } from '../auth/AuthScreen'

/** Any address the app has no page for. */
export function NotFoundPage() {
  return (
    <AuthScreen>
      <div data-testid="not-found">
        <h1>Page not found</h1>
        <p>There&apos;s nothing at this address. The link may be old or mistyped.</p>
        <Link className="auth-submit auth-submit-link" to="/">
          Go home
        </Link>
      </div>
    </AuthScreen>
  )
}

/** Shown in place of the app when a page throws, so nobody lands on the router's debug page. */
export function RouteErrorPage() {
  const error = useRouteError()
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />
  return (
    <AuthScreen>
      <div data-testid="route-error" role="alert">
        <h1>Something went wrong</h1>
        <p>This page hit a problem. Reloading usually fixes it.</p>
        <button
          type="button"
          className="auth-submit"
          onClick={() => {
            window.location.reload()
          }}
        >
          Reload
        </button>
        <Link className="auth-textlink" to="/">
          Go home
        </Link>
      </div>
    </AuthScreen>
  )
}
