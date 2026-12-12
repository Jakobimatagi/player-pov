import { useSyncExternalStore } from 'react'
import { ChevronsUpDown, LogOut, MonitorOff } from 'lucide-react'
import { useNavigate } from 'react-router'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { initialsOf } from '@/lib/initials'
import { accountName } from '../auth/displayName'
import { getAuthSnap, signOut, subscribeAuth } from '../auth/session'

export function AccountMenu({
  name: given,
  variant = 'avatar',
}: {
  /** The signed-in email. Empty while the session loads: the menu shows a placeholder. */
  name: string
  /** `sidebar` is the full-width row at the bottom of the side nav. */
  variant?: 'avatar' | 'sidebar'
}) {
  const navigate = useNavigate()
  const loading = given === ''
  const user = useSyncExternalStore(subscribeAuth, getAuthSnap, getAuthSnap).session?.user
  // The display name when there is one, so the initials match the Members list.
  const name = accountName(given, user)
  // Under the display name, the email it signs in with.
  const email = name !== given ? given : null
  const initials = initialsOf(name)

  async function out(scope: 'local' | 'global') {
    await signOut(scope)
    navigate('/login?signedout=1', { replace: true })
  }

  const avatar = (
    <Avatar className="size-8 rounded-lg">
      {loading ? (
        // Spans, not the Skeleton div: this sits inside the trigger button.
        <span
          className="block size-8 animate-pulse rounded-lg bg-muted"
          data-testid="account-loading"
        />
      ) : (
        <AvatarFallback className="rounded-lg bg-primary/15 text-xs font-semibold text-primary">
          {initials}
        </AvatarFallback>
      )}
    </Avatar>
  )

  return (
    <DropdownMenu>
      {variant === 'sidebar' ? (
        <DropdownMenuTrigger
          aria-label="Account"
          className="flex w-full items-center gap-2 rounded-lg p-2 text-left text-sm outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[state=open]:bg-sidebar-accent group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:p-0"
        >
          {avatar}
          <span className="grid min-w-0 flex-1 leading-tight group-data-[collapsible=icon]:hidden">
            {loading ? (
              <span className="block h-4 w-32 animate-pulse rounded-md bg-muted" />
            ) : (
              <>
                <span className="truncate font-medium">{name}</span>
                <span className="truncate text-xs text-muted-foreground">Signed in</span>
              </>
            )}
          </span>
          <ChevronsUpDown className="size-4 text-muted-foreground group-data-[collapsible=icon]:hidden" />
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger
          aria-label="Account"
          className="grid size-11 place-items-center rounded-full outline-none focus-visible:focus-ring"
        >
          {avatar}
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        align="end"
        side={variant === 'sidebar' ? 'top' : 'bottom'}
        className="w-60"
      >
        {loading ? null : (
          <>
            <DropdownMenuLabel className="grid font-normal">
              <span className="truncate text-foreground">{name}</span>
              {email != null ? (
                <span className="truncate text-xs text-muted-foreground">{email}</span>
              ) : null}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={() => void out('local')}>
          <LogOut />
          Sign out
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => void out('global')}>
          <MonitorOff />
          Sign out everywhere
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
