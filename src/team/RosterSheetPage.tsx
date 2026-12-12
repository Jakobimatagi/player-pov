import { useId, useState, type KeyboardEvent } from 'react'
import type { PositionCode } from '../data/database.types'
import type { RosterPatch } from '../data/roster'
import {
  checkGradYear,
  checkHeight,
  checkJersey,
  checkName,
  checkWeight,
  duplicateJerseys,
  formatHeight,
  jerseyTakenBy,
  matchesFilter,
  parsePositions,
  parseRosterTable,
  plural,
  splitNewPlayers,
  POSITION_CODES,
  sortRoster,
  type CellCheck,
  type RosterFilter,
  type RosterPlayer,
  type RosterSort,
} from './roster'
import { NotesControl, NotesThread } from './NotesThread'
import { LABEL_PRIVATE, LABEL_SHARED, summarizeNotes, type DepthNote } from './depthNotes'
import { TeamShell } from './TeamShell'
import { useDepthNotes } from './useDepthNotes'
import { useTeamRoster } from './useTeamRoster'
import './team.css'

const FILTERS: { id: RosterFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'offense', label: 'Offense' },
  { id: 'defense', label: 'Defense' },
  { id: 'special', label: 'Special teams' },
  { id: 'unassigned', label: 'No position' },
]

const SORTS: { id: RosterSort; label: string }[] = [
  { id: 'jersey', label: '#' },
  { id: 'name', label: 'Name' },
  { id: 'position', label: 'Pos' },
  { id: 'gradYear', label: 'Grad yr' },
]

export function RosterSheetPage() {
  const team = useTeamRoster()
  const { snap, demo, players } = team
  const notes = useDepthNotes(snap, demo)
  const [notesFor, setNotesFor] = useState<string | null>(null)
  const threadPlayer = players.find((player) => player.id === notesFor) ?? null
  const [filter, setFilter] = useState<RosterFilter>('all')
  const [sort, setSort] = useState<RosterSort>('jersey')
  const [search, setSearch] = useState('')
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const headCoach = demo || snap.role === 'head_coach'
  const needle = search.trim().toLowerCase()
  const shown = sortRoster(
    players.filter(
      (player) =>
        matchesFilter(player, filter) &&
        (needle === '' ||
          player.name.toLowerCase().includes(needle) ||
          String(player.jersey ?? '') === needle.replace(/^#/, '')),
    ),
    sort,
  )
  const typedIn = sortRoster(
    players.filter((player) => player.userId == null),
    'name',
  )
  const shared = duplicateJerseys(players)

  /** Runs a save and reports it. Resolves true on success, false after showing the error. */
  async function run(action: () => Promise<unknown>, ok?: string): Promise<boolean> {
    setNotice(null)
    try {
      await action()
      if (ok) setNotice({ kind: 'ok', text: ok })
      return true
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not save' })
      return false
    }
  }

  const patch = (player: RosterPlayer, change: RosterPatch) =>
    run(() => team.update(player.id, change))

  // Nothing but the loading line until the roster arrives, so "0 players" never flashes.
  if (team.loading) {
    return (
      <TeamShell title="Roster" snap={snap} demo={demo} wide>
        <p className="loading-line" role="status">
          Loading…
        </p>
      </TeamShell>
    )
  }

  return (
    <TeamShell title="Roster" snap={snap} demo={demo} wide>
      <div className="sheet-toolbar">
        <input
          className="playbook-search"
          type="search"
          aria-label="Search roster"
          placeholder="Search name or #"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <button
          type="button"
          className="playbook-action"
          aria-expanded={pasteOpen}
          onClick={() => setPasteOpen((open) => !open)}
        >
          Import roster
        </button>
      </div>
      <div className="roster-filters" role="group" aria-label="Show">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={filter === item.id}
            onClick={() => setFilter(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {pasteOpen ? (
        <PastePanel
          roster={players}
          onImport={async (rows) => {
            await team.add(rows)
            setPasteOpen(false)
            setNotice({
              kind: 'ok',
              text: `Added ${plural(rows.length, 'player')}`,
            })
          }}
        />
      ) : null}
      {notice ? (
        <p
          className={notice.kind === 'ok' ? 'playbook-success' : 'auth-error'}
          role={notice.kind === 'ok' ? 'status' : 'alert'}
        >
          {notice.text}
        </p>
      ) : null}
      {team.error ? <p className="auth-error">{team.error}</p> : null}
      {notes.error ? <p className="auth-error">{notes.error}</p> : null}
      {threadPlayer != null ? (
        <div className="sheet-thread">
          <NotesThread
            key={threadPlayer.id}
            player={threadPlayer}
            notes={notes.byPlayer.get(threadPlayer.id)}
            api={notes}
            onClose={() => setNotesFor(null)}
          />
        </div>
      ) : null}

      <p className="sheet-count">
        {shown.length === players.length
          ? plural(players.length, 'player')
          : `${shown.length} of ${plural(players.length, 'player')}`}
      </p>
      {shared.size > 0 ? (
        <p className="sheet-warning" role="status">
          Same number on more than one player:{' '}
          {[...shared]
            .map(([number, wearers]) => `#${number} (${wearers.map((p) => p.name).join(', ')})`)
            .join('; ')}
          . Saved as is; change one if that is a typo.
        </p>
      ) : null}
      <div className="sheet-scroll">
        <table className="sheet" aria-label="Roster">
          <colgroup>
            <col className="c-jersey" />
            <col className="c-name" />
            <col className="c-position" />
            <col className="c-gradYear" />
            <col className="c-also" />
            <col className="c-ht" />
            <col className="c-wt" />
            <col className="c-account" />
            <col className="c-notes" />
            <col className="c-depthnotes" />
            <col className="c-actions" />
          </colgroup>
          <thead>
            <tr>
              {SORTS.map((item) => (
                <th
                  key={item.id}
                  aria-sort={sort === item.id ? 'ascending' : 'none'}
                  className={`col-${item.id}`}
                >
                  <button type="button" onClick={() => setSort(item.id)}>
                    {item.label}
                    {sort === item.id ? ' ▲' : ''}
                  </button>
                </th>
              ))}
              <th>Also plays</th>
              <th className="col-num">Ht</th>
              <th className="col-num">Wt</th>
              <th>Account</th>
              <th className="col-notes">{LABEL_PRIVATE}</th>
              <th>Depth notes</th>
              <th>
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((player) => (
              <tr key={player.id} data-testid={`row-${player.id}`}>
                <td className="col-jersey">
                  <Cell
                    label={`Number for ${player.name}`}
                    value={player.jersey == null ? '' : String(player.jersey)}
                    check={checkJersey}
                    inputMode="numeric"
                    warning={jerseyWarning(players, player)}
                    onCommit={(jersey) => patch(player, { jersey })}
                  />
                </td>
                <td className="col-name">
                  <Cell
                    label={`Name for ${player.name}`}
                    value={player.name}
                    check={checkName}
                    onCommit={(name) => patch(player, { name })}
                  />
                </td>
                <td className="col-position">
                  <select
                    className="sheet-cell"
                    aria-label={`Position for ${player.name}`}
                    value={player.position ?? ''}
                    disabled={player.userId != null && !headCoach}
                    title={
                      player.userId != null && !headCoach
                        ? 'Only the head coach changes the position of a player with an app account'
                        : undefined
                    }
                    onChange={(event) => {
                      const value = event.currentTarget.value
                      void patch(player, {
                        position: value === '' ? null : (value as PositionCode),
                      })
                    }}
                  >
                    <option value="">—</option>
                    {POSITION_CODES.map((code) => (
                      <option key={code}>{code}</option>
                    ))}
                  </select>
                </td>
                <td className="col-gradYear">
                  <Cell
                    label={`Grad year for ${player.name}`}
                    value={player.gradYear == null ? '' : String(player.gradYear)}
                    check={checkGradYear}
                    inputMode="numeric"
                    onCommit={(gradYear) => patch(player, { gradYear })}
                  />
                </td>
                <td>
                  <Cell
                    label={`Other positions for ${player.name}`}
                    value={player.altPositions.join(', ')}
                    check={(raw) => ({
                      ok: true,
                      value: parsePositions(raw).filter((code) => code !== player.position),
                    })}
                    onCommit={(altPositions) => patch(player, { altPositions })}
                  />
                </td>
                <td className="col-num">
                  <Cell
                    label={`Height for ${player.name}`}
                    value={formatHeight(player.heightIn)}
                    placeholder={`5'10"`}
                    check={checkHeight}
                    onCommit={(heightIn) => patch(player, { heightIn })}
                  />
                </td>
                <td className="col-num">
                  <Cell
                    label={`Weight for ${player.name}`}
                    value={player.weightLb == null ? '' : String(player.weightLb)}
                    check={checkWeight}
                    inputMode="numeric"
                    onCommit={(weightLb) => patch(player, { weightLb })}
                  />
                </td>
                <td className="col-account">
                  {player.userId == null ? (
                    <span className="sheet-badge">No account</span>
                  ) : (
                    <span className="sheet-account">
                      <span className="sheet-badge" data-linked="true">
                        App account
                      </span>
                      {typedIn.length > 0 ? (
                        <select
                          className="sheet-cell sheet-merge"
                          aria-label={`Merge a typed-in row into ${player.name}`}
                          value=""
                          onChange={(event) => {
                            const dropId = event.currentTarget.value
                            const drop = players.find((row) => row.id === dropId)
                            if (drop == null) return
                            void run(
                              () => team.merge(player.id, dropId),
                              `Merged ${drop.name} into ${player.name}`,
                            )
                          }}
                        >
                          <option value="">Merge…</option>
                          {typedIn.map((row) => (
                            <option key={row.id} value={row.id}>
                              {row.jersey == null ? '' : `#${row.jersey} `}
                              {row.name}
                            </option>
                          ))}
                        </select>
                      ) : null}
                    </span>
                  )}
                </td>
                <td className="col-notes">
                  {player.notes !== '' ? (
                    <span className="sheet-notes-label">{LABEL_PRIVATE}</span>
                  ) : null}
                  <Cell
                    label={`Private staff notes for ${player.name}`}
                    value={player.notes}
                    check={(raw) => ({ ok: true, value: raw.slice(0, 1000) })}
                    onCommit={(text) => patch(player, { notes: text })}
                  />
                </td>
                <td className="col-depthnotes">
                  <DepthNotesCell notes={notes.byPlayer.get(player.id)} />
                  <NotesControl
                    player={player}
                    notes={notes.byPlayer.get(player.id)}
                    open={notesFor === player.id}
                    onToggle={() => setNotesFor(notesFor === player.id ? null : player.id)}
                  />
                </td>
                <td className="col-actions">
                  {player.userId != null ? null : confirmDelete === player.id ? (
                    <span className="sheet-confirm">
                      <button
                        type="button"
                        className="playbook-action danger"
                        onClick={() => {
                          setConfirmDelete(null)
                          void run(() => team.remove(player.id), `${player.name} removed`)
                        }}
                      >
                        Delete
                      </button>
                      <button
                        type="button"
                        className="playbook-action"
                        onClick={() => setConfirmDelete(null)}
                      >
                        Keep
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="sheet-delete"
                      aria-label={`Delete ${player.name}`}
                      onClick={() => setConfirmDelete(player.id)}
                    >
                      ✕
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AddRow roster={players} onAdd={(row) => run(() => team.add([row]), `${row.name} added`)} />
      <p className="sheet-hint">
        Changes save when you leave a cell or press Enter. Players with an app account come from
        invites; remove them on the Members tab. Staff notes are never shown to players. Depth notes
        are read by every coach; a player reads only the ones marked {LABEL_SHARED}.
      </p>
    </TeamShell>
  )
}

/** "Also #12: Marcus Hill" when another player wears this number. */
function jerseyWarning(roster: readonly RosterPlayer[], player: RosterPlayer): string | undefined {
  const others = jerseyTakenBy(roster, player.jersey, player.id)
  if (others.length === 0) return undefined
  return `Also #${player.jersey}: ${others.map((other) => other.name).join(', ')}`
}

/**
 * A text cell that commits a checked value on blur or Enter, and reverts on Escape. A value
 * that fails the check (or fails to save) stays in the cell with its message, so an edit is
 * never dropped without saying so.
 */
function Cell<T>({
  label,
  value,
  check,
  onCommit,
  placeholder,
  inputMode,
  warning,
}: {
  label: string
  value: string
  check: (raw: string) => CellCheck<T>
  /** Resolves false when the save failed. */
  onCommit: (value: T) => Promise<boolean>
  placeholder?: string
  inputMode?: 'numeric' | 'text'
  /** A note that doesn't block the save, like a number another player wears. */
  warning?: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const messageId = useId()
  const shown = draft ?? value

  function commit() {
    if (draft == null || draft === value) {
      setDraft(null)
      setError(null)
      return
    }
    const result = check(draft)
    if (!result.ok) {
      setError(result.error)
      return
    }
    const typed = draft
    setDraft(null)
    setError(null)
    void onCommit(result.value).then((saved) => {
      if (saved) return
      setDraft(typed)
      setError('Not saved. Press Enter to try again or Esc to undo.')
    })
  }

  function onKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault()
      commit()
    } else if (event.key === 'Escape') {
      setDraft(null)
      setError(null)
    }
  }

  return (
    <span className="sheet-cell-wrap">
      <input
        className="sheet-cell"
        aria-label={label}
        aria-invalid={error != null}
        aria-describedby={error != null || warning != null ? messageId : undefined}
        data-warning={error == null && warning != null ? 'true' : undefined}
        title={error ?? warning}
        value={shown}
        placeholder={placeholder}
        inputMode={inputMode}
        onChange={(event) => {
          setDraft(event.currentTarget.value)
          setError(null)
        }}
        onBlur={commit}
        onKeyDown={onKey}
      />
      {error != null ? (
        <span id={messageId} className="sheet-cell-error" role="alert">
          {error}
        </span>
      ) : warning != null ? (
        <span id={messageId} className="visually-hidden">
          {warning}
        </span>
      ) : null}
    </span>
  )
}

/** Who can read this player's depth notes: shared count, private count, or nothing. */
function DepthNotesCell({ notes }: { notes: readonly DepthNote[] | undefined }) {
  const { shared, private: hidden } = summarizeNotes(notes)
  if (shared + hidden === 0) return null
  return (
    <span className="sheet-notes-label" data-shared={shared > 0}>
      {[
        shared > 0 ? `${LABEL_SHARED} (${shared})` : null,
        hidden > 0 ? `Private (${hidden})` : null,
      ]
        .filter(Boolean)
        .join(' · ')}
    </span>
  )
}

function AddRow({
  roster,
  onAdd,
}: {
  roster: readonly RosterPlayer[]
  onAdd: (row: RosterPatch & { name: string }) => Promise<boolean>
}) {
  const [name, setName] = useState('')
  const [jersey, setJersey] = useState('')
  const [position, setPosition] = useState<PositionCode | ''>('')
  const [error, setError] = useState<string | null>(null)
  const typedNumber = checkJersey(jersey)
  const taken = typedNumber.ok ? jerseyTakenBy(roster, typedNumber.value) : []

  async function submit() {
    const checkedName = checkName(name)
    const number = checkJersey(jersey)
    if (!checkedName.ok) {
      setError(checkedName.error)
      return
    }
    if (!number.ok) {
      setError(number.error)
      return
    }
    setError(null)
    const added = await onAdd({
      name: checkedName.value,
      jersey: number.value,
      position: position === '' ? null : position,
    })
    if (!added) return
    setName('')
    setJersey('')
    setPosition('')
  }

  return (
    <form
      className="sheet-add"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <input
        className="sheet-cell sheet-add-jersey"
        aria-label="New player number"
        placeholder="#"
        inputMode="numeric"
        value={jersey}
        onChange={(event) => setJersey(event.target.value)}
      />
      <input
        className="sheet-cell sheet-add-name"
        aria-label="New player name"
        placeholder="Player name"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <select
        className="sheet-cell"
        aria-label="New player position"
        value={position}
        onChange={(event) => setPosition(event.target.value as PositionCode | '')}
      >
        <option value="">Pos</option>
        {POSITION_CODES.map((code) => (
          <option key={code}>{code}</option>
        ))}
      </select>
      <button type="submit" className="playbook-action primary">
        + Add player
      </button>
      {error ? (
        <span className="auth-error" role="alert">
          {error}
        </span>
      ) : taken.length > 0 ? (
        <span className="sheet-warning" role="status">
          #{jersey.trim().replace(/^#/, '')} is also {taken.map((other) => other.name).join(', ')}.
          You can still add this player.
        </span>
      ) : null}
    </form>
  )
}

function PastePanel({
  roster,
  onImport,
}: {
  roster: readonly RosterPlayer[]
  onImport: (rows: (RosterPatch & { name: string })[]) => Promise<void>
}) {
  const [text, setText] = useState('')
  const [fileName, setFileName] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const parsed = parseRosterTable(text)
  const { fresh, existing } = splitNewPlayers(parsed.players, roster)

  return (
    <section className="folder-panel" aria-label="Import roster">
      <h2>Import roster</h2>
      <p className="folder-hint">
        Choose a CSV file, or paste rows copied from Excel or Google Sheets. With a header row,
        columns are matched by name: Name (or First and Last), Number, Position, Class or Grad year,
        Height, Weight. Other columns are ignored. Without a header, use that order with the number
        first. To bring a roster over from Hudl or another app, export it as a CSV file and choose
        it here.
      </p>
      <label className="playbook-action sheet-file">
        Choose CSV file
        <input
          type="file"
          accept=".csv,.tsv,.txt,text/csv,text/plain"
          className="visually-hidden"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            if (file == null) return
            if (file.size > 1_000_000) {
              setError('That file is over 1 MB. Export only the roster columns and try again.')
              return
            }
            setError(null)
            setFileName(file.name)
            void file.text().then(setText)
          }}
        />
      </label>
      {fileName ? <span className="folder-hint"> {fileName}</span> : null}
      <textarea
        className="sheet-paste"
        aria-label="Rows to import"
        rows={6}
        placeholder={
          'Number,First Name,Last Name,Position,Class,Height,Weight\n12,Marcus,Hill,QB,Jr,6-2,190'
        }
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setFileName(null)
        }}
      />
      {text.trim() !== '' ? (
        <div className="folder-hint" role="status">
          <p>
            {fresh.length} new {fresh.length === 1 ? 'player' : 'players'} ready
            {existing.length > 0
              ? `, ${existing.length} already on the roster (skipped: ${existing
                  .slice(0, 3)
                  .map((player) => player.name)
                  .join(', ')}${existing.length > 3 ? '…' : ''})`
              : ''}
            .
          </p>
          {parsed.columns.length > 0 ? <p>Columns found: {parsed.columns.join(', ')}.</p> : null}
          {parsed.problems.length > 0 ? (
            <p>
              {parsed.problems.slice(0, 3).join('; ')}
              {parsed.problems.length > 3 ? `; and ${parsed.problems.length - 3} more` : ''}
            </p>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="playbook-actions">
        <button
          type="button"
          className="playbook-action primary"
          disabled={busy || fresh.length === 0}
          onClick={() => {
            setBusy(true)
            setError(null)
            onImport(fresh)
              .catch((err: unknown) =>
                setError(err instanceof Error ? err.message : 'Could not add'),
              )
              .finally(() => setBusy(false))
          }}
        >
          Add {fresh.length || ''} to roster
        </button>
      </div>
    </section>
  )
}
