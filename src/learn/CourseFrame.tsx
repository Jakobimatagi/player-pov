import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CoachLayout } from '../app/CoachLayout'
import type { TeamRole } from '../data/database.types'
import { unlockCall } from './courseView'

/** Coaches get the coach nav; players and signed-out readers get the plain frame. */
export function CourseFrame({
  role,
  account,
  title,
  eyebrow,
  back,
  children,
}: {
  role: TeamRole | null
  account: string
  title: ReactNode
  eyebrow?: ReactNode
  back?: { to: string; label: string }
  children: ReactNode
}) {
  const staff = role === 'head_coach' || role === 'coach'
  return (
    <CoachLayout
      title={title}
      eyebrow={eyebrow}
      back={back}
      account={account}
      nav={staff}
      className="max-w-3xl"
    >
      {children}
    </CoachLayout>
  )
}

/** Shown in place of locked lessons: what unlocks them, and the button for this reader. */
export function UnlockCard({
  role,
  signedIn,
  title = 'Unlock the full course',
}: {
  role: TeamRole | null
  signedIn: boolean
  title?: string
}) {
  const call = unlockCall(role, signedIn)
  return (
    <section
      className="flex flex-col gap-4 rounded-xl border border-primary/30 bg-primary/10 p-5 sm:flex-row sm:items-center"
      data-testid="unlock-card"
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary/20 text-primary">
        <Lock className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{call.text}</p>
      </div>
      {call.action != null && (
        <Button asChild size="lg" className="shrink-0 px-4">
          <Link to={call.action.to}>{call.action.label}</Link>
        </Button>
      )}
    </section>
  )
}
