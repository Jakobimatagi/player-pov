import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Wordmark } from '@/components/brand/Wordmark'
import { BRAND } from '@/lib/brand'

export function AuthScreen({
  children,
  hint,
  banner,
}: {
  children: ReactNode
  hint?: string
  banner?: string
}) {
  return (
    <div className="auth-screen">
      <p className="auth-wordmark">
        {/* A full load, not a router link: only a fresh visit to / shows the landing page. */}
        <a
          href="/"
          aria-label={`${BRAND.name} home`}
          className="inline-flex rounded-md text-inherit no-underline outline-none focus-visible:focus-ring"
        >
          <Wordmark />
        </a>
      </p>
      {banner ? <p className="auth-banner">{banner}</p> : null}
      <div className="auth-card" data-testid="auth-card">
        {children}
      </div>
      {hint ? <p className="auth-hint">{hint}</p> : null}
    </div>
  )
}

export function AuthField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="auth-field">
      <span>{label}</span>
      {children}
    </label>
  )
}

/** The line above a button that creates an account or starts a purchase. */
export function LegalAgreement({ action }: { action: string }) {
  return (
    <p className="mt-3 text-sm text-muted-foreground" data-testid="legal-agreement">
      By {action}, you agree to the{' '}
      <Link to="/terms" className="underline hover:text-foreground">
        Terms of Service
      </Link>{' '}
      and{' '}
      <Link to="/privacy" className="underline hover:text-foreground">
        Privacy Policy
      </Link>
      .
    </p>
  )
}
