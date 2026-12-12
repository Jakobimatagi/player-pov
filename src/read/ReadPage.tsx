import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Link, useSearchParams } from 'react-router'
import { cn } from 'cn'
import { CoachLayout } from '../app/CoachLayout'
import { getAuthSnap, startAuth, subscribeAuth } from '../auth/session'
import { listPlays, loadPlay, type PlayRow } from '../data/plays'
import { listReadKeys } from '../data/readKeys'
import { supabase } from '../data/supabase'
import { COVERAGE_INFO, COVERAGES } from './coverages'
import { DailyRead } from './DailyRead'
import { ReadGame, type Round, type RoundRecord } from './ReadGame'
import { createRng, hashSeed, shuffle } from './rng'
import { SNAP_MAX } from './score'
import { teamOffense } from './teamPlay'
import { accountLabel } from '@/lib/account'

type Tab = 'daily' | 'team'

/**
 * Reads in the app. Daily is the same game as the public page. Team plays runs the
 * coach's own offense plays against each coverage, graded by the reads the coach set
 * on the play sheet.
 */
export function ReadPage() {
  const snap = useSyncExternalStore(subscribeAuth, getAuthSnap, getAuthSnap)
  useEffect(() => {
    startAuth()
  }, [])
  const [params, setParams] = useSearchParams()
  const playId = params.get('play')
  const tab: Tab = playId != null || params.get('tab') === 'team' ? 'team' : 'daily'
  const staff = snap.role === 'head_coach' || snap.role === 'coach'

  const pick = (next: Tab) => setParams(next === 'team' ? { tab: 'team' } : {})

  return (
    <CoachLayout
      title="QB reads"
      eyebrow="Read the coverage, make the throw"
      back={{ to: '/', label: 'Home' }}
      account={accountLabel(snap.session?.user.email, supabase == null ? 'Account' : null)}
      nav={staff}
      wide
    >
      <div className="mb-3 flex gap-2" role="tablist">
        {(
          [
            ['daily', 'Daily Read'],
            ['team', 'Our plays'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={cn(
              'rounded-lg border px-3 py-1.5 text-sm font-medium',
              tab === id ? 'border-primary bg-primary/15' : 'bg-card hover:bg-accent',
            )}
            onClick={() => pick(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="h-[min(80dvh,760px)] overflow-hidden rounded-xl border">
        {tab === 'daily' ? (
          <div className="h-full overflow-y-auto">
            <DailyRead />
          </div>
        ) : playId != null ? (
          <TeamPlayGame playId={playId} onExit={() => setParams({ tab: 'team' })} />
        ) : (
          <TeamPlayList teamId={snap.teamId} onPick={(id) => setParams({ play: id })} />
        )}
      </div>
    </CoachLayout>
  )
}

function TeamPlayList({ teamId, onPick }: { teamId: string | null; onPick: (id: string) => void }) {
  const [plays, setPlays] = useState<PlayRow[] | 'error' | null>(null)
  useEffect(() => {
    if (teamId == null || supabase == null) return
    let live = true
    listPlays(teamId)
      .then((rows) => {
        if (live)
          setPlays(rows.filter((row) => row.side === 'offense' && row.current_version != null))
      })
      .catch(() => {
        if (live) setPlays('error')
      })
    return () => {
      live = false
    }
  }, [teamId])

  if (teamId == null || supabase == null) {
    return (
      <p className="p-6 text-sm text-muted-foreground">Join a team to practice your own plays.</p>
    )
  }
  if (plays == null) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>
  if (plays === 'error') return <p className="p-6">Couldn’t load your plays.</p>
  if (plays.length === 0) {
    return <p className="p-6 text-sm text-muted-foreground">No offense plays yet.</p>
  }
  return (
    <div className="h-full overflow-y-auto p-4">
      <p className="mb-3 text-sm text-muted-foreground">
        Pick a play. You get a snap against each coverage your coach set a read for.
      </p>
      <ul className="divide-y rounded-xl border bg-card">
        {plays.map((play) => (
          <li key={play.id}>
            <button
              type="button"
              className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-accent"
              onClick={() => onPick(play.id)}
            >
              <span className="font-medium">{play.name}</span>
              <span className="text-sm text-muted-foreground">Practice</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

type TeamLoad =
  | { status: 'loading' }
  | { status: 'error'; text: string }
  | { status: 'ready'; name: string; rounds: Round[]; keyed: boolean }

function TeamPlayGame({ playId, onExit }: { playId: string; onExit: () => void }) {
  const [load, setLoad] = useState<TeamLoad>({ status: 'loading' })
  const [index, setIndex] = useState(0)
  const [records, setRecords] = useState<RoundRecord[]>([])
  const [seed] = useState(() => Math.floor(Math.random() * 1e9))

  useEffect(() => {
    let live = true
    Promise.all([loadPlay(playId), listReadKeys(playId)])
      .then(([play, keys]) => {
        if (!live) return
        const team = teamOffense(play.compiled)
        if (team == null) {
          setLoad({
            status: 'error',
            text: 'This play needs a QB and at least one receiver to practice reads.',
          })
          return
        }
        const coverages = keys.length > 0 ? keys.map((key) => key.coverage) : [...COVERAGES]
        const rng = createRng(hashSeed(`team:${playId}:${seed}`))
        const rounds = shuffle(rng, coverages).map((coverage, i) => {
          const key = keys.find((row) => row.coverage === coverage)
          return {
            id: `team-${playId}-${seed}-${i}`,
            title: play.row.name,
            spec: { offense: team.offense, coverage, disguise: rng() < 0.35, flavor: rng() },
            coachKey: key == null ? null : { slot: key.throwTo, note: key.note },
          }
        })
        setLoad({ status: 'ready', name: play.row.name, rounds, keyed: keys.length > 0 })
      })
      .catch(() => {
        if (live) setLoad({ status: 'error', text: 'Couldn’t load this play.' })
      })
    return () => {
      live = false
    }
  }, [playId, seed])

  const total = useMemo(
    () => records.reduce((sum, record) => sum + record.score.total, 0),
    [records],
  )

  if (load.status === 'loading')
    return <p className="p-6 text-sm text-muted-foreground">Loading…</p>
  if (load.status === 'error') {
    return (
      <div className="p-6">
        <p>{load.text}</p>
        <button type="button" className="btn mt-3" onClick={onExit}>
          Back to plays
        </button>
      </div>
    )
  }

  const round = load.rounds[index]
  if (round == null) {
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4 p-6 text-center">
        <p className="text-sm text-muted-foreground">{load.name}</p>
        <p className="font-display text-5xl font-bold tabular-nums">
          {total}
          <span className="text-xl text-muted-foreground">/{load.rounds.length * SNAP_MAX}</span>
        </p>
        <ul className="divide-y rounded-xl border bg-card text-left text-sm">
          {records.map((record, i) => (
            <li key={i} className="flex justify-between px-4 py-2">
              <span>{COVERAGE_INFO[record.coverage].name}</span>
              <span className="text-muted-foreground">
                {record.verdict.right ? 'Right read' : 'Missed read'}
              </span>
              <span className="font-semibold tabular-nums">{record.score.total}</span>
            </li>
          ))}
        </ul>
        {!load.keyed ? (
          <p className="text-sm text-muted-foreground">
            Your coach hasn’t set reads for this play yet, so these were graded on the best open
            throw.
          </p>
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setRecords([])
              setIndex(0)
            }}
          >
            Run it again
          </button>
          <button type="button" className="btn primary" onClick={onExit}>
            Another play
          </button>
        </div>
        <Link className="text-sm text-muted-foreground underline" to={`/plays/${playId}`}>
          Open the play sheet
        </Link>
      </div>
    )
  }

  return (
    <ReadGame
      key={`${round.id}-${records.length}`}
      round={round}
      roundLabel={`Snap ${index + 1} of ${load.rounds.length}`}
      doneLabel={index + 1 < load.rounds.length ? 'Next snap' : 'See my score'}
      onDone={(record) => {
        setRecords((current) => [...current, record])
        setIndex((current) => current + 1)
      }}
    />
  )
}
