import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { Link, Navigate } from 'react-router'
import { Clapperboard, FolderOpen, Trash2, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CoachLayout } from '../app/CoachLayout'
import { getAuthSnap, startAuth, subscribeAuth } from '../auth/session'
import { deleteFilm, listFilm, listPackWeeks, type Film, type PackWeek } from '../data/film'
import { supabase } from '../data/supabase'
import { formatDuration, formatGameDate, packWeekLabel, statusLabel } from './filmView'
import { DEMO_FILMS } from './demoFilm'
import { accountLabel } from '@/lib/account'

type Load =
  | { status: 'loading' }
  | { status: 'error'; text: string }
  | { status: 'ready'; films: Film[]; weeks: PackWeek[] }

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback)

/**
 * /film: the team's games. Scheme HQ stores no video: a game comes from a Hudl export
 * opened on Chart from film, and its clips stay on the coach's computer. Coaches see each game's
 * status and delete it here. Players are sent home; they learn from the 3D play.
 */
export function FilmPage() {
  const snap = useSyncExternalStore(subscribeAuth, getAuthSnap, getAuthSnap)
  const demo = supabase == null
  const teamId = snap.teamId
  const [fetched, setFetched] = useState<Load>({ status: 'loading' })
  const [notice, setNotice] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  useEffect(() => {
    startAuth()
  }, [])

  const fetchFilm = useCallback(async (): Promise<Load> => {
    if (teamId == null) return { status: 'loading' }
    try {
      const [films, weeks] = await Promise.all([listFilm(teamId), listPackWeeks(teamId)])
      return { status: 'ready', films, weeks }
    } catch (err) {
      return { status: 'error', text: message(err, 'Could not load film') }
    }
  }, [teamId])

  const reload = useCallback(async () => {
    if (!demo) setFetched(await fetchFilm())
  }, [demo, fetchFilm])

  useEffect(() => {
    if (demo || teamId == null) return
    let live = true
    void fetchFilm().then((next) => {
      if (live) setFetched(next)
    })
    return () => {
      live = false
    }
  }, [demo, teamId, fetchFilm])

  if (!demo && snap.ready && snap.session == null) {
    return <Navigate to="/login?next=/film" replace />
  }
  if (!demo && snap.membershipLoaded && snap.role === 'player') {
    return <Navigate to="/" replace />
  }

  const load: Load = demo ? { status: 'ready', films: DEMO_FILMS, weeks: [] } : fetched

  async function remove(film: Film) {
    setBusyId(film.id)
    try {
      await deleteFilm(film.id)
      setNotice(`${film.title} was deleted.`)
      await reload()
    } catch (err) {
      setNotice(message(err, 'Could not delete this film.'))
    } finally {
      setBusyId(null)
      setConfirmDelete(null)
    }
  }

  return (
    <CoachLayout
      title="Game film"
      eyebrow="Coach"
      account={accountLabel(snap.session?.user.email, demo ? 'Coach' : null)}
    >
      <div className="grid gap-6">
        {demo ? (
          <p className="rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
            Example film. Connect a backend and sign in as a coach to add your own.
          </p>
        ) : null}

        {notice ? (
          <div
            role="status"
            className="flex items-start justify-between gap-3 rounded-lg border bg-muted/40 px-4 py-3 text-sm"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="-m-1 rounded p-1 text-muted-foreground hover:text-foreground"
              aria-label="Dismiss"
            >
              <X className="size-4" />
            </button>
          </div>
        ) : null}

        <section aria-labelledby="add-film" className="grid gap-3 rounded-xl border bg-card p-4">
          <div className="flex items-center gap-2">
            <Clapperboard className="size-5 text-primary" aria-hidden />
            <h2 id="add-film" className="text-base font-semibold">
              Add a game
            </h2>
          </div>
          <p className="text-sm text-muted-foreground">
            Open a Hudl export on Chart from film. The clips stay on your computer; only the plays
            you chart are saved.
          </p>
          <div>
            <Button size="lg" asChild>
              <Link to="/chart">
                <FolderOpen /> Open a Hudl export
              </Link>
            </Button>
          </div>
        </section>

        {load.status === 'loading' ? (
          <p className="text-sm text-muted-foreground">Loading film…</p>
        ) : load.status === 'error' ? (
          <p className="text-sm text-destructive">{load.text}</p>
        ) : (
          <section aria-labelledby="film-list" className="grid gap-3">
            <h2 id="film-list" className="text-base font-semibold">
              Team film
            </h2>
            {load.films.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                No games yet. Open your first Hudl export above.
              </p>
            ) : (
              <ul className="grid gap-3">
                {load.films.map((film) => (
                  <FilmRow
                    key={film.id}
                    film={film}
                    demo={demo}
                    week={load.weeks.find((w) => w.id === film.folderId) ?? null}
                    busy={busyId === film.id}
                    confirming={confirmDelete === film.id}
                    onAskDelete={() => setConfirmDelete(film.id)}
                    onCancelDelete={() => setConfirmDelete(null)}
                    onDelete={() => void remove(film)}
                  />
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </CoachLayout>
  )
}

function FilmRow({
  film,
  demo,
  week,
  busy,
  confirming,
  onAskDelete,
  onCancelDelete,
  onDelete,
}: {
  film: Film
  demo: boolean
  week: PackWeek | null
  busy: boolean
  confirming: boolean
  onAskDelete: () => void
  onCancelDelete: () => void
  onDelete: () => void
}) {
  const details = [
    film.opponent,
    formatGameDate(film.gameDate) === '—' ? null : formatGameDate(film.gameDate),
    film.durationMs ? formatDuration(film.durationMs) : null,
  ].filter(Boolean)

  return (
    <li className="grid gap-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium break-words">{film.title}</span>
            <Badge variant={film.status === 'done' ? 'secondary' : 'outline'}>
              {statusLabel(film.status)}
            </Badge>
          </div>
          {details.length > 0 ? (
            <p className="text-sm text-muted-foreground">{details.join(' · ')}</p>
          ) : null}
          {week ? (
            <p className="text-xs text-muted-foreground">
              Scout pack: {packWeekLabel(week.opponent, week.name)}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {film.source === 'hudl_export' ? (
            <Button size="lg" variant="secondary" asChild>
              <Link to="/chart">
                <FolderOpen /> Open export
              </Link>
            </Button>
          ) : null}
          {confirming ? (
            <>
              <Button size="lg" variant="destructive" disabled={busy} onClick={onDelete}>
                <Trash2 /> {busy ? 'Deleting…' : 'Delete for good'}
              </Button>
              <Button size="lg" variant="ghost" disabled={busy} onClick={onCancelDelete}>
                Cancel
              </Button>
            </>
          ) : (
            <Button
              size="icon-lg"
              variant="ghost"
              disabled={demo || busy}
              onClick={onAskDelete}
              aria-label={`Delete ${film.title}`}
            >
              <Trash2 />
            </Button>
          )}
        </div>
      </div>

      {confirming ? (
        <p className="text-sm text-muted-foreground">
          This removes the game and its plays from Scheme HQ. Clips on your computer are not
          touched.
        </p>
      ) : null}
      {film.source === 'upload' ? (
        <p className="text-sm text-muted-foreground">
          This game was uploaded before Scheme HQ stopped storing video. Its plays and tags are
          kept; the video is no longer available here.
        </p>
      ) : null}
    </li>
  )
}
