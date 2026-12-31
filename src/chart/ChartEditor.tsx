import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { Link } from 'react-router'
import { MousePointer2, Redo2, Route, Save, Send, Trash2, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { linkClipPlay } from '../data/chart'
import { fileInFolder, loadPlay, publishPlay, savePlay, StaleVersionError } from '../data/plays'
import type { FormationTemplate } from '../diagram/templates'
import { editorReducer } from '../editor/actions'
import { compileChart } from '../editor/compileAdapter'
import { EditorCanvas } from '../editor/EditorCanvas'
import type { Hit } from '../editor/hitTest'
import {
  chartLayout,
  createEditorState,
  isLegRef,
  type LegRef,
  type PlayerRef,
} from '../editor/state'
import { breadcrumb, type Folder } from '../playbook/folders'
import { WeakPointNav } from '../editor/WeakPointNav'
import type { TrackedPlay } from '../vision/toSource'
import { ALL_LAYERS, type ChartLayers } from '../editor/chartLayers'
import { LayerFilters } from './LayerFilters'
import { ChartPlayback } from './ChartPlayback'
import { playName, type ChartClip } from './chartClips'
import { DiagramScene } from '../diagram/DiagramScene'
import { browserStore } from '../diagram/script'
import { stashImport } from '../diagram/cleanImport'
import type { Diagram } from '../diagram/types'
import { useScenePalette } from '../theme/useScenePalette'

/** Open a Clean diagram in the play drawing page, in a new tab, as a new play to redraw. */
function openInEditor(diagram: Diagram, name: string) {
  const key = stashImport(name, diagram, browserStore())
  if (key) window.open(`/diagram?import=${key}`, '_blank', 'noopener')
}
import { startChart } from './chartStart'

type Drag = { kind: 'align'; ref: PlayerRef } | { kind: 'leg'; ref: LegRef }

const FIELD =
  'h-9 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:focus-ring dark:bg-control/30'

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback)

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)

/**
 * The play editor beside the clip: the existing editor canvas and reducer. Starts from the
 * breakdown's formation when it matches one, else a blank 11-on-11, or from the play
 * already charted from this clip. Saves through the normal play save path and links the
 * play to the clip.
 */
export function ChartEditor({
  clip,
  teamId,
  demo,
  templates,
  folders,
  onCharted,
  onSaved,
  tracked = null,
  clipTime,
  onSeek,
}: {
  clip: ChartClip
  teamId: string | null
  demo: boolean
  templates: readonly FormationTemplate[]
  /** Folders a new play can be filed in. */
  folders: readonly Folder[]
  /** The clip now links this play. */
  onCharted: (playId: string) => void
  /** A save went through (new play or new version). */
  onSaved?: () => void
  /** A play the tracker drew from the clip; loading it replaces what is on the canvas. */
  tracked?: TrackedPlay | null
  /** The clip's playhead, so "Next weak point" starts from where the coach is watching. */
  clipTime?: number
  /** Seek the clip to a moment (seconds), for a weak point. */
  onSeek?: (seconds: number) => void
}) {
  const [start] = useState(() =>
    startChart({ name: playName(clip), side: clip.side, formation: clip.formation, templates }),
  )
  const [state, dispatch] = useReducer(editorReducer, start, (s) =>
    createEditorState({ source: s.source, look: s.look }),
  )
  const [loading, setLoading] = useState(clip.playId != null && !demo)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [folderId, setFolderId] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [publishing, setPublishing] = useState(false)
  const [filedIn, setFiledIn] = useState<string | null>(null)
  const [width, setWidth] = useState(360)
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  // A tracked play replaced the canvas and isn't saved yet (load leaves `dirty` false).
  const [trackedUnsaved, setTrackedUnsaved] = useState(false)
  // What is drawn, to check one layer at a time. Never changes the chart itself.
  const [layers, setLayers] = useState<ChartLayers>(ALL_LAYERS)
  // Raw: the tracked play as tracked. Clean: redrawn as a play diagram, when there is one.
  const [view, setView] = useState<'raw' | 'clean'>('clean')
  const palette = useScenePalette()
  const clean = tracked?.clean ?? null
  const showClean = view === 'clean' && clean != null
  // Seconds after the snap while the charted play runs; null when it is still.
  const [playT, setPlayT] = useState<number | null>(null)

  // Bring in a play the tracker drew, keeping this clip's saved play (if any) as its base, so
  // saving makes a new version of it. Done while rendering, when `tracked` changes.
  const [seenTracked, setSeenTracked] = useState(tracked)
  if (tracked !== seenTracked) {
    setSeenTracked(tracked)
    if (tracked != null) {
      dispatch({
        type: 'load',
        source: tracked.source,
        look: tracked.look,
        playId: state.playId,
        baseVersion: state.baseVersion,
        lookId: state.lookId,
        lookBaseVersion: state.lookBaseVersion,
        confidence: tracked.confidence,
      })
      setTrackedUnsaved(true)
      setNotice('The tracked play is on the canvas. Check the flagged points, then save.')
    }
  }

  // Re-open the play this clip was charted into, so saving makes a new version of it.
  useEffect(() => {
    if (clip.playId == null || demo) return
    let cancelled = false
    loadPlay(clip.playId).then(
      (loaded) => {
        if (cancelled) return
        dispatch({
          type: 'load',
          source: loaded.source,
          look: loaded.look?.source ?? start.look,
          playId: loaded.row.id,
          baseVersion: loaded.version,
          lookId: loaded.look?.id ?? null,
          lookBaseVersion: loaded.look?.version ?? null,
        })
        setLoading(false)
      },
      (err: unknown) => {
        if (cancelled) return
        setLoadError(message(err, 'Could not open the charted play.'))
        setLoading(false)
      },
    )
    return () => {
      cancelled = true
    }
    // Only when the clip's play changes; `start` is fixed for this clip.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.playId, demo])

  useEffect(() => {
    const el = box.current
    if (el == null) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(240, Math.floor(entry.contentRect.width)))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return
      const mod = event.metaKey || event.ctrlKey
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        dispatch({ type: event.shiftKey ? 'redo' : 'undo' })
      } else if (!mod && (event.key === 'Delete' || event.key === 'Backspace')) {
        removeSelectedLeg()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const layout = useMemo(() => chartLayout(state), [state])
  const rel = (at: { x: number; y: number }) => ({
    dx: at.x - layout.los,
    dy: at.y - layout.ballY,
  })
  // The broadcast view, like the Wide angle: the offense moves right, the whole field width shows.
  const height = Math.round(Math.min(460, Math.max(240, (width * 53.3) / 40)))

  const selection = state.selection
  const selectedPlayer: PlayerRef | null =
    selection != null ? { side: selection.side, slot: selection.slot } : null
  const selectedLeg = isLegRef(selection) && selection.leg >= 0 ? selection : null

  function removeSelectedLeg() {
    if (selectedLeg == null) return
    dispatch({ type: 'removeLeg', ref: selectedLeg })
  }

  function onHit(hit: Hit) {
    setNotice(null)
    if (hit.kind === 'waypoint') {
      dispatch({ type: 'select', target: hit.ref })
      dispatch({ type: 'beginDrag' })
      drag.current = { kind: 'leg', ref: hit.ref }
    } else if (hit.kind === 'player') {
      dispatch({ type: 'select', target: hit.ref })
      if (state.tool === 'select') {
        dispatch({ type: 'beginDrag' })
        drag.current = { kind: 'align', ref: hit.ref }
      }
    } else if (hit.kind === 'segment') {
      dispatch({ type: 'select', target: hit.ref })
    } else if (state.tool === 'route' && selectedPlayer != null) {
      const player = layout.players.find(
        (p) => p.ref.side === selectedPlayer.side && p.ref.slot === selectedPlayer.slot,
      )
      const legs = player ? player.points.length - 1 : 0
      dispatch({ type: 'addLeg', ref: selectedPlayer, to: rel(hit) })
      // Select the new end point, so the next tap carries on from it and a drag moves it.
      dispatch({ type: 'select', target: { ...selectedPlayer, leg: legs } })
      dispatch({ type: 'beginDrag' })
      drag.current = { kind: 'leg', ref: { ...selectedPlayer, leg: legs } }
    } else {
      dispatch({ type: 'select', target: null })
    }
  }

  function onDrag(at: { x: number; y: number }) {
    const d = drag.current
    if (d == null) return
    const to = rel(at)
    if (d.kind === 'align') dispatch({ type: 'moveAlign', ref: d.ref, dx: to.dx, dy: to.dy })
    else dispatch({ type: 'moveLeg', ref: d.ref, to })
  }

  function onDragEnd() {
    if (drag.current == null) return
    drag.current = null
    dispatch({ type: 'endDrag' })
  }

  async function save() {
    setError(null)
    setNotice(null)
    const chart = compileChart(state.source, state.look)
    if (chart.play == null) {
      dispatch({ type: 'compiled', issues: chart.issues })
      setError(chart.issues[0]?.message ?? 'The play does not compile yet.')
      return
    }
    if (demo || teamId == null) {
      onSaved?.()
      setNotice('Example mode: the play compiles. Connect a backend and sign in to save it.')
      return
    }
    setSaving(true)
    try {
      const first = state.playId == null
      const saved = await savePlay({
        teamId,
        playId: state.playId,
        expectedVersion: state.baseVersion,
        name: state.name.trim() || playName(clip),
        source: state.source,
        look: { id: state.lookId, expectedVersion: state.lookBaseVersion, source: state.look },
      })
      dispatch({
        type: 'saved',
        baseVersion: saved.version,
        lookBaseVersion: saved.lookVersion,
        playId: saved.playId,
        lookId: saved.lookId,
      })
      if (first && folderId) {
        await fileInFolder(folderId, [saved.playId])
        setFiledIn(folderId)
      }
      if (clip.playId !== saved.playId) {
        await linkClipPlay(clip.id, saved.playId)
        onCharted(saved.playId)
      }
      setTrackedUnsaved(false)
      onSaved?.()
      setNotice(first ? 'Saved as a draft and linked to this clip.' : 'Saved a new version.')
    } catch (err) {
      setError(
        err instanceof StaleVersionError
          ? 'This play was changed somewhere else. Reload the page to see the saved version.'
          : message(err, 'Could not save the play.'),
      )
    } finally {
      setSaving(false)
    }
  }

  async function publish() {
    if (state.playId == null) return
    setError(null)
    setPublishing(true)
    try {
      await publishPlay(state.playId)
      setNotice('Published. Players see it once its folder is assigned to them.')
    } catch (err) {
      setError(message(err, 'Could not publish the play.'))
    } finally {
      setPublishing(false)
    }
  }

  if (loading) return <p className="text-sm text-muted-foreground">Opening the charted play…</p>

  const liveFolders = folders.filter((f) => !f.archived)
  const formationNote =
    clip.playId != null && state.playId != null
      ? 'The play charted from this clip.'
      : start.formation
        ? `Lined up from ${start.formation}${clip.formation && clip.formation !== start.formation ? ` (breakdown: ${clip.formation})` : ''}.`
        : clip.formation
          ? `No formation matches “${clip.formation}”, so this starts from a blank 11-on-11.`
          : 'A blank 11-on-11. Drag players onto their alignment.'

  return (
    <div className="grid min-w-0 gap-3">
      {loadError ? (
        <p role="alert" className="text-sm text-destructive">
          {loadError}
        </p>
      ) : null}
      <div className="grid gap-1.5">
        <label htmlFor="chart-play-name" className="text-sm font-medium">
          Play name
        </label>
        <input
          id="chart-play-name"
          maxLength={80}
          value={state.name}
          onChange={(e) => dispatch({ type: 'rename', name: e.target.value })}
          className={FIELD}
        />
        <p className="text-xs text-muted-foreground">{formationNote}</p>
      </div>

      <div role="toolbar" aria-label="Chart tools" className="flex flex-wrap items-center gap-1.5">
        <div role="group" aria-label="Tool" className="flex gap-1">
          <Button
            type="button"
            size="sm"
            variant={state.tool === 'select' ? 'default' : 'outline'}
            aria-pressed={state.tool === 'select'}
            onClick={() => dispatch({ type: 'setTool', tool: 'select' })}
          >
            <MousePointer2 /> Move
          </Button>
          <Button
            type="button"
            size="sm"
            variant={state.tool === 'route' ? 'default' : 'outline'}
            aria-pressed={state.tool === 'route'}
            onClick={() => dispatch({ type: 'setTool', tool: 'route' })}
          >
            <Route /> Route
          </Button>
        </div>
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          aria-label="Remove leg"
          title="Remove the selected leg (Delete)"
          disabled={selectedLeg == null}
          onClick={removeSelectedLeg}
        >
          <Trash2 />
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          aria-label="Undo"
          title="Undo (⌘Z)"
          disabled={state.past.length === 0}
          onClick={() => dispatch({ type: 'undo' })}
        >
          <Undo2 />
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          aria-label="Redo"
          title="Redo (⇧⌘Z)"
          disabled={state.future.length === 0}
          onClick={() => dispatch({ type: 'redo' })}
        >
          <Redo2 />
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {state.tool === 'route'
          ? selectedPlayer
            ? 'Tap the field to add the next point of the route. Drag a point to move it.'
            : 'Tap a player, then tap the field for each point of the route.'
          : 'Drag a player to their alignment at the snap, or drag a route point.'}
      </p>

      {clean ? (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Chart view">
          <div className="inline-flex rounded-lg border p-0.5">
            {(['clean', 'raw'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                className={`rounded-md px-3 py-1 text-xs ${view === v ? 'bg-primary/10 font-medium' : 'hover:bg-muted'}`}
                onClick={() => setView(v)}
              >
                {v === 'clean' ? 'Clean' : 'Raw'}
              </button>
            ))}
          </div>
          {showClean ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => openInEditor(clean, state.name || playName(clip))}
            >
              <Route /> Redraw in the play editor
            </Button>
          ) : null}
        </div>
      ) : null}

      {showClean ? (
        <>
          <p className="text-xs text-muted-foreground">
            Clean: everyone where they lined up, the routes on a pass or the blocks and the ball
            carrier on a run, as straight legs. Raw shows every tracked step.
          </p>
          <div ref={box} className="min-w-0 overflow-hidden rounded-xl border">
            <DiagramScene
              diagram={clean}
              width={width}
              height={Math.min(560, Math.round(width * 1.25))}
              interactive={false}
              palette={palette}
            />
          </div>
        </>
      ) : (
        <>
          <WeakPointNav
            state={state}
            {...(clipTime != null ? { clipTime } : {})}
            onJump={(point) => {
              dispatch({ type: 'select', target: point.ref })
              if (point.t != null) onSeek?.(point.t)
            }}
          />

          <LayerFilters layers={layers} onChange={setLayers} />
          <ChartPlayback
            state={state}
            layout={layout}
            snapSeconds={clip.snapMs != null ? clip.snapMs / 1000 : null}
            onSeek={onSeek}
            onTime={setPlayT}
          />

          <div ref={box} className="min-w-0 overflow-hidden rounded-xl border">
            <EditorCanvas
              layers={layers}
              playT={playT}
              state={state}
              width={width}
              height={height}
              rotate={0}
              behind={12}
              ahead={28}
              onHit={onHit}
              onDrag={onDrag}
              onDragEnd={onDragEnd}
            />
          </div>
        </>
      )}

      {state.issues.length > 0 ? (
        <ul className="grid list-disc gap-1 pl-5 text-sm text-destructive">
          {state.issues.slice(0, 4).map((issue, i) => (
            <li key={i}>{issue.message}</li>
          ))}
        </ul>
      ) : null}

      <div className="grid gap-3 rounded-xl border bg-card p-3">
        {state.playId == null && !demo ? (
          <div className="grid gap-1.5">
            <label htmlFor="chart-folder" className="text-sm font-medium">
              Add to a folder{' '}
              <span className="font-normal text-muted-foreground">
                (a scout pack section, or any playbook folder)
              </span>
            </label>
            <select
              id="chart-folder"
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
              className={FIELD}
            >
              <option value="">No folder</option>
              {liveFolders
                .map((f) => ({
                  id: f.id,
                  path: breadcrumb(folders, f.id)
                    .map((b) => b.name)
                    .join(' › '),
                }))
                .sort((a, b) => a.path.localeCompare(b.path))
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.path}
                  </option>
                ))}
            </select>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" disabled={saving} onClick={() => void save()}>
            <Save />{' '}
            {saving
              ? 'Saving…'
              : state.playId != null
                ? 'Save new version'
                : folderId
                  ? 'Save to folder'
                  : 'Save play'}
          </Button>
          {state.playId != null ? (
            <Button
              type="button"
              variant="outline"
              disabled={publishing || state.dirty || trackedUnsaved}
              title={state.dirty || trackedUnsaved ? 'Save first' : undefined}
              onClick={() => void publish()}
            >
              <Send /> {publishing ? 'Publishing…' : 'Publish'}
            </Button>
          ) : null}
          {(state.dirty || trackedUnsaved) && state.playId != null ? (
            <span className="text-xs text-muted-foreground">Unsaved changes</span>
          ) : null}
        </div>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="text-sm">
            {notice}
          </p>
        ) : null}
        {state.playId != null ? (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <Link
              className="font-medium text-primary hover:underline"
              to={`/plays/${state.playId}`}
            >
              Open play sheet
            </Link>
            <Link
              className="font-medium text-primary hover:underline"
              to={filedIn || folderId ? `/playbook?folder=${filedIn || folderId}` : '/playbook'}
            >
              Assign as homework
            </Link>
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">
          Homework goes out by folder: publish the play (the play sheet fills in each position’s 3
          A’s and 3 R’s first), then assign its folder in the playbook.
        </p>
      </div>
    </div>
  )
}
