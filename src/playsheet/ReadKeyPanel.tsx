import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { listReadKeys, saveReadKey, type ReadKey } from '../data/readKeys'
import type { PlayFile } from '../play/types'
import { COVERAGE_INFO, COVERAGES, type Coverage } from '../read/coverages'

const RECEIVERS = new Set(['WR', 'TE', 'RB', 'FB'])

type Draft = Record<Coverage, { throwTo: string; note: string }>

function emptyDraft(): Draft {
  const draft = {} as Draft
  for (const coverage of COVERAGES) draft[coverage] = { throwTo: '', note: '' }
  return draft
}

/**
 * The QB's read on an offense play: against each coverage, who gets the ball. Players
 * practice it in the read game, where the throw is graded against these answers.
 */
export function ReadKeyPanel({
  playId,
  teamId,
  file,
  editable,
  fixture,
}: {
  playId: string
  teamId: string
  file: PlayFile
  editable: boolean
  /** Demo and test sheets keep answers in memory only. */
  fixture: boolean
}) {
  const receivers = file.players.filter(
    (player) => player.team === 'offense' && RECEIVERS.has(player.position),
  )
  const hasQb = file.players.some((player) => player.team === 'offense' && player.position === 'QB')
  const [keys, setKeys] = useState<ReadKey[] | null>(fixture ? [] : null)
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [state, setState] = useState<
    { kind: 'idle' | 'saving' | 'saved' } | { kind: 'error'; text: string }
  >({
    kind: 'idle',
  })

  useEffect(() => {
    if (fixture) return
    let live = true
    listReadKeys(playId)
      .then((rows) => {
        if (!live) return
        setKeys(rows)
        const next = emptyDraft()
        for (const row of rows) next[row.coverage] = { throwTo: row.throwTo, note: row.note }
        setDraft(next)
      })
      .catch(() => {
        if (live) setState({ kind: 'error', text: 'Couldn’t load the reads for this play.' })
      })
    return () => {
      live = false
    }
  }, [fixture, playId])

  if (!hasQb || receivers.length === 0) return null

  const labelOf = (slot: string) => {
    const player = receivers.find((p) => p.id === slot)
    return player == null
      ? slot
      : `${player.id.toUpperCase()} (${player.position} ${player.jersey})`
  }

  async function save() {
    setState({ kind: 'saving' })
    try {
      if (!fixture) {
        for (const coverage of COVERAGES) {
          const row = draft[coverage]
          const before = keys?.find((key) => key.coverage === coverage)
          if ((before?.throwTo ?? '') === row.throwTo && (before?.note ?? '') === row.note.trim())
            continue
          await saveReadKey({ teamId, playId, coverage, throwTo: row.throwTo, note: row.note })
        }
      }
      setKeys(
        COVERAGES.filter((coverage) => draft[coverage].throwTo !== '').map((coverage) => ({
          coverage,
          throwTo: draft[coverage].throwTo,
          note: draft[coverage].note.trim(),
        })),
      )
      setState({ kind: 'saved' })
    } catch (error) {
      setState({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Couldn’t save the reads.',
      })
    }
  }

  const set = (coverage: Coverage, patch: Partial<Draft[Coverage]>) => {
    setDraft((current) => ({ ...current, [coverage]: { ...current[coverage], ...patch } }))
    setState({ kind: 'idle' })
  }

  const keyed = keys?.length ?? 0

  return (
    <section
      className="mt-6 rounded-xl border bg-card p-4"
      aria-label="QB reads"
      data-testid="read-keys"
    >
      <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">QB reads</h2>
          <p className="text-sm text-muted-foreground">
            {editable
              ? 'Pick where the ball goes against each coverage. Players practice this play in the read game and get graded against your answers.'
              : 'Where the ball goes against each coverage, from your coach.'}
          </p>
        </div>
        <Link className="btn" to={`/read?play=${playId}`} data-testid="practice-reads">
          Practice this read
        </Link>
      </header>
      {keys == null ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {keys != null && !editable && keyed === 0 ? (
        <p className="text-sm text-muted-foreground">
          No reads set yet. The game grades the best open throw.
        </p>
      ) : null}
      {keys != null ? (
        <ul className="divide-y">
          {COVERAGES.map((coverage) => {
            const row = draft[coverage]
            if (!editable && row.throwTo === '') return null
            return (
              <li
                key={coverage}
                className="grid gap-2 py-2 sm:grid-cols-[7rem_12rem_1fr] sm:items-center"
              >
                <span className="text-sm font-semibold">{COVERAGE_INFO[coverage].name}</span>
                {editable ? (
                  <>
                    <select
                      className="h-9 rounded-md border bg-background px-2 text-sm"
                      aria-label={`${COVERAGE_INFO[coverage].name}: throw to`}
                      value={row.throwTo}
                      onChange={(event) => set(coverage, { throwTo: event.target.value })}
                    >
                      <option value="">No answer</option>
                      {receivers.map((player) => (
                        <option key={player.id} value={player.id}>
                          {labelOf(player.id)}
                        </option>
                      ))}
                    </select>
                    <input
                      className="h-9 rounded-md border bg-background px-2 text-sm"
                      aria-label={`${COVERAGE_INFO[coverage].name}: why`}
                      placeholder="Why, in a line (optional)"
                      maxLength={280}
                      value={row.note}
                      disabled={row.throwTo === ''}
                      onChange={(event) => set(coverage, { note: event.target.value })}
                    />
                  </>
                ) : (
                  <>
                    <span className="text-sm">{labelOf(row.throwTo)}</span>
                    <span className="text-sm text-muted-foreground">{row.note}</span>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      ) : null}
      {editable && keys != null ? (
        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            className="btn primary"
            disabled={state.kind === 'saving'}
            onClick={() => void save()}
            data-testid="save-read-keys"
          >
            Save reads
          </button>
          {state.kind === 'saved' ? (
            <span className="text-sm text-muted-foreground">Saved.</span>
          ) : null}
        </div>
      ) : null}
      {state.kind === 'error' ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {state.text}
        </p>
      ) : null}
    </section>
  )
}
