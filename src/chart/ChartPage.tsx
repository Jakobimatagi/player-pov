import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type ReactNode,
} from 'react'
import { Navigate, useParams } from 'react-router'
import {
  CheckCircle2,
  CircleAlert,
  Download,
  FileArchive,
  FolderOpen,
  Loader2,
  Sparkles,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { fieldConfig } from '../field/fieldConfig'
import { useAutoCharting, teamColors, type AutoStatus } from './useAutoCharting'
import { autoMark, type AutoMark } from './autoMark'
import type { TeamColors } from '../film/autoPlay'
import { autoResultsFile } from './autoResults'
import { playsToStart, readOutcomes, rememberOutcome, type AutoOutcome } from './autoResume'
import { aiTestSetEnabled } from './aiTestSet'
import { AiTestPanel } from './AiTestPanel'
import { loadGameColors, type GameColors } from '../film/gameColors'
import { loadGameColorsRemote } from '../data/gameColors'
import type { HashRule } from '../field/fieldConfig'
import { cn } from '@/lib/utils'
import { CoachLayout } from '../app/CoachLayout'
import { getAuthSnap, startAuth, subscribeAuth } from '../auth/session'
import { loadChartGame, setClipSnap, type ChartGame } from '../data/chart'
import { loadSavedCharts, recordSnapCorrection, type SavedChart } from '../data/clipTracks'
import { listFolders } from '../data/plays'
import { downloadClipVideo, storedClipIds } from '../data/clipVideos'
import { supabase } from '../data/supabase'
import { useFormationTemplates } from '../diagram/useFormationTemplates'
import { filesFromDrop, filesFromFolder, filesFromZip, type ExportFile } from '../film/exportFiles'
import type { Folder } from '../playbook/folders'
import { ChartEditor } from './ChartEditor'
import {
  clipFileKey,
  clipFromRead,
  filterClips,
  filterOptions,
  matchExportFiles,
  NO_FILTER,
  SIDE_LABEL,
  situation,
  snapFromTime,
  type ChartClip,
  type ClipFilter,
} from './chartClips'
import { ClipPlayer, type ClipControls, type ClipMedia } from './ClipPlayer'
import type { FormationTemplate } from '../diagram/templates'
import type { TrackedPlay } from '../vision/toSource'
import { useClipTracking } from './TrackPanel'
import { readTapLog, recordTaps, tapStats, type TapStats } from './tapLog'
import { EXAMPLE_GAME, openedExport, rememberExport } from './exportSession'
import { accountLabel } from '@/lib/account'

const SELECT =
  'h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:focus-ring dark:bg-control/30'

const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback)

/** The example game from the export opened on /chart, when there is no backend. */
function exampleGame(): ChartGame | null {
  const opened = openedExport(EXAMPLE_GAME)
  if (opened?.read == null) return null
  return {
    id: EXAMPLE_GAME,
    title: opened.name.replace(/\.zip$/i, '') || 'Example game',
    opponent: null,
    gameDate: null,
    clips: opened.read.plays.map(clipFromRead),
  }
}

/**
 * /chart/:gameId: the clip list on the left (filter by side, down and formation), the clip
 * playing from the coach's own export in the middle, and the play editor on the right. The
 * video is read from the local file and never uploaded. Stacks at tablet width.
 */
export function ChartPage() {
  const { gameId = '' } = useParams()
  const snap = useSyncExternalStore(subscribeAuth, getAuthSnap, getAuthSnap)
  const demo = supabase == null
  const teamId = snap.teamId
  const templates = useFormationTemplates(demo ? null : teamId, demo)
  const [game, setGame] = useState<ChartGame | null>(() => (demo ? exampleGame() : null))
  const [loadError, setLoadError] = useState<string | null>(null)
  const [files, setFiles] = useState<ExportFile[] | null>(() => openedExport(gameId)?.files ?? null)
  const [openError, setOpenError] = useState<string | null>(null)
  const [opening, setOpening] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [filter, setFilter] = useState<ClipFilter>(NO_FILTER)
  const [clipId, setClipId] = useState<string | null>(null)
  const [folders, setFolders] = useState<Folder[]>([])
  const [snapBusy, setSnapBusy] = useState(false)
  const [snapError, setSnapError] = useState<string | null>(null)
  // Charts saved on an earlier visit; null until they are read.
  const [savedCharts, setSavedCharts] = useState<ReadonlyMap<string, SavedChart> | null>(() =>
    demo ? new Map() : null,
  )
  const [savedError, setSavedError] = useState<string | null>(null)
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, AutoOutcome>>(() =>
    readOutcomes(typeof localStorage === 'undefined' ? null : localStorage, gameId),
  )
  const [taps, setTaps] = useState<TapStats>(() => tapStats(readTapLog()))

  useEffect(() => {
    startAuth()
  }, [])

  useEffect(() => {
    if (demo || teamId == null) return
    let cancelled = false
    loadChartGame(gameId).then(
      (g) => {
        if (cancelled) return
        setGame(g)
        loadSavedCharts(g.clips.map((c) => c.id)).then(
          (saved) => {
            // Keep anything charted while this was loading.
            if (!cancelled) setSavedCharts((now) => new Map([...saved, ...(now ?? [])]))
          },
          (err: unknown) => {
            if (!cancelled) setSavedError(message(err, 'Could not read the saved charts.'))
          },
        )
      },
      (err: unknown) => {
        if (!cancelled) setLoadError(message(err, 'Could not open that game.'))
      },
    )
    listFolders(teamId).then(
      ({ folders: list }) => {
        if (!cancelled) setFolders(list)
      },
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [demo, teamId, gameId])

  // No export opened on this computer: play the clips stored with the game, if it has any
  // (a game cut from a whole-game video on /chart/cut stores each kept play's clip).
  useEffect(() => {
    if (demo || teamId == null || game == null || files != null) return
    let cancelled = false
    storedClipIds(teamId).then(
      (stored) => {
        if (cancelled) return
        const remote: ExportFile[] = game.clips
          .filter((c) => stored.has(c.id))
          .flatMap((c) =>
            c.files.map((f) => ({
              name: f.fileName,
              size: f.size,
              open: () => downloadClipVideo(teamId, c.id),
            })),
          )
        if (remote.length > 0) setFiles(remote)
      },
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [demo, teamId, game, files])

  const clips = useMemo(() => game?.clips ?? [], [game])
  const options = useMemo(() => filterOptions(clips), [clips])
  const shown = useMemo(() => filterClips(clips, filter), [clips, filter])
  const clip = clips.find((c) => c.id === clipId) ?? shown[0] ?? null
  const matched = useMemo(
    () => (files ? matchExportFiles(clips, files) : new Map<string, ExportFile>()),
    [clips, files],
  )
  const local = useMemo(() => loadGameColors(gameId), [gameId])
  const [remoteColors, setRemoteColors] = useState<GameColors | null>(null)
  useEffect(() => {
    if (demo || teamId == null) return
    let cancelled = false
    loadGameColorsRemote(gameId).then(
      (c) => {
        if (!cancelled) setRemoteColors(c)
      },
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [demo, teamId, gameId])
  const hashRule = local?.hashRule ?? 'NFHS'
  const cfg = useMemo(() => fieldConfig(hashRule), [hashRule])
  // The game's own colours (any computer), else what this computer kept.
  const colors = useMemo(() => teamColors(remoteColors ?? local), [remoteColors, local])
  const storage = typeof localStorage === 'undefined' ? null : localStorage
  const wideFile = (c: ChartClip) => {
    const wide = c.files.find((f) => /wide/i.test(f.angle)) ?? c.files[0]
    return wide ? (matched.get(clipFileKey(c.id, wide.angle)) ?? null) : null
  }
  const [aiTest] = useState(() =>
    aiTestSetEnabled(
      window.location.search,
      typeof localStorage === 'undefined' ? null : localStorage,
    ),
  )
  const autoRun = useAutoCharting({
    clips,
    fileFor: wideFile,
    cfg,
    teamId,
    demo,
    colors,
    // The model's second look at each play. Null runs no model. To try one, pass
    // { reader, model } with a PlayReader from film/aiPass.ts.
    ai: null,
    onSettled: (c, snapT, s) => {
      if (s.state === 'done' && s.saveError == null && !demo) {
        const chart = { snapConfidence: s.run.snapConfidence, kickGuess: s.run.kickGuess }
        setSavedCharts((m) => new Map(m ?? []).set(c.id, chart))
      } else if (s.state === 'needs' || s.state === 'skipped') {
        const outcome: AutoOutcome = {
          state: s.state,
          message: s.message,
          ...(s.state === 'skipped' ? { kind: s.kind } : {}),
        }
        rememberOutcome(storage, gameId, c.id, outcome)
        setOutcomes((m) => new Map(m).set(c.id, outcome))
      }
      // The film's snap, set on the clip when the coach hasn't set one.
      if (snapT != null && c.snapMs == null) void saveSnap(c, snapFromTime(c, snapT), 'auto')
    },
  })
  const settled = {
    has: (id: string) => savedCharts?.has(id) === true || outcomes.has(id),
  }
  const left = files == null ? [] : playsToStart(clips, settled, (c) => wideFile(c) != null)
  // Chart by themselves: once the clips are open and the saved charts are read, the rest.
  const autoStarted = useRef(false)
  useEffect(() => {
    if (autoStarted.current || autoRun.running || files == null || clips.length === 0) return
    if (savedCharts == null) return
    autoStarted.current = true
    if (left.length > 0) void autoRun.runAll(left)
    // Runs once per opened export; the rest are read when it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, clips.length, matched, savedCharts])
  // The detector runs in this tab: closing it stops the run, so ask first.
  useEffect(() => {
    if (!autoRun.running) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [autoRun.running])
  // One mark per play: this visit's run, else what an earlier visit left.
  const marks = new Map<string, AutoMark>()
  for (const c of clips) {
    const mark = autoMark(autoRun.status.get(c.id), savedCharts?.get(c.id), outcomes.get(c.id))
    if (mark) marks.set(c.id, mark)
  }
  const countMarks = (...want: AutoMark[]) =>
    [...marks.values()].filter((m) => want.includes(m)).length
  const autoDone = countMarks('charted', 'check', 'unsaved')
  const autoNeeds = countMarks('needs')
  const autoSkipped = countMarks('kick', 'noplay')
  // Charted, but with a close call on the snap or a kick look: worth a quick look.
  const autoCheck = countMarks('check')
  const autoUnsaved = countMarks('unsaved')

  function saveAutoResults() {
    const blob = new Blob(
      [JSON.stringify(autoResultsFile(game?.title ?? 'game', clips, autoRun.status), null, 1)],
      {
        type: 'application/json',
      },
    )
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${(game?.title ?? 'game').replace(/[^\w-]+/g, '-')}-auto-chart.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
  }

  const clipFiles = useMemo(() => {
    const out = new Map<string, ExportFile>()
    if (clip == null) return out
    for (const f of clip.files) {
      const hit = matched.get(clipFileKey(clip.id, f.angle))
      if (hit) out.set(f.angle, hit)
    }
    return out
  }, [clip, matched])

  if (!demo && snap.ready && snap.session == null) {
    return <Navigate to={`/login?next=${encodeURIComponent(`/chart/${gameId}`)}`} replace />
  }
  if (!demo && snap.membershipLoaded && snap.role === 'player') {
    return <Navigate to="/" replace />
  }
  if (demo && game == null) return <Navigate to="/chart" replace />

  async function open(load: () => Promise<{ files: ExportFile[]; name: string } | null>) {
    setOpenError(null)
    setOpening(true)
    try {
      const picked = await load()
      if (!picked) {
        setOpenError('Drop the export zip or its folder.')
        return
      }
      const hits = matchExportFiles(clips, picked.files)
      if (hits.size === 0) {
        setOpenError(
          'None of these clips belong to this game. Open the export it was imported from.',
        )
        return
      }
      rememberExport({ filmId: gameId, name: picked.name, files: picked.files, read: null })
      setFiles(picked.files)
    } catch (err) {
      setOpenError(message(err, 'Could not read that export.'))
    } finally {
      setOpening(false)
    }
  }

  function updateClip(id: string, patch: Partial<ChartClip>) {
    setGame((g) =>
      g == null ? g : { ...g, clips: g.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) },
    )
  }

  async function saveSnap(
    target: ChartClip,
    snapMs: number | null,
    by: 'coach' | 'auto' = 'coach',
  ) {
    setSnapError(null)
    const before = target.snapMs
    updateClip(target.id, { snapMs })
    if (demo) return
    setSnapBusy(true)
    try {
      await setClipSnap(target.id, snapMs)
      // A coach's snap that differs from the film's is kept as a label for tuning the finder.
      if (by === 'coach' && snapMs != null && teamId) {
        await recordSnapCorrection({ clipId: target.id, teamId, coachT: snapMs / 1000 }).catch(
          () => {},
        )
      }
    } catch (err) {
      updateClip(target.id, { snapMs: before })
      setSnapError(message(err, 'Could not save the snap.'))
    } finally {
      setSnapBusy(false)
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDragging(false)
    void open(() => filesFromDrop(e.dataTransfer))
  }

  const title = game?.title ?? (loadError ? 'Chart from film' : 'Loading…')

  return (
    <CoachLayout
      title={title}
      back={{ to: '/chart', label: 'Chart from film' }}
      wide
      account={accountLabel(snap.session?.user.email, demo ? 'Coach' : null)}
    >
      {loadError ? (
        <p role="alert" className="text-sm text-destructive">
          {loadError}
        </p>
      ) : game == null ? (
        <p className="text-sm text-muted-foreground">Loading the game…</p>
      ) : clips.length === 0 ? (
        <p className="text-sm text-muted-foreground">This game has no plays yet.</p>
      ) : (
        <div className="@container">
          {/* Sized by the room next to the sidebar, not the window: one, two, then three columns. */}
          <div className="grid min-w-0 grid-cols-1 gap-5 @2xl:grid-cols-[11rem_minmax(0,1fr)] @2xl:items-start @4xl:grid-cols-[11rem_minmax(0,1.25fr)_minmax(17rem,1fr)]">
            <aside
              aria-label="Plays"
              className="flex min-w-0 flex-col gap-3 @2xl:sticky @2xl:top-24 @2xl:row-span-2 @2xl:max-h-[calc(100svh-7rem)] @4xl:row-span-1"
            >
              {demo ? (
                <p className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
                  Example mode. Nothing is saved.
                </p>
              ) : null}
              <div className="grid grid-cols-3 gap-2 @2xl:grid-cols-1">
                <label className="grid gap-1 text-xs font-medium">
                  Side
                  <select
                    className={SELECT}
                    value={filter.side}
                    onChange={(e) =>
                      setFilter({ ...filter, side: e.target.value as ClipFilter['side'] })
                    }
                  >
                    <option value="all">All</option>
                    {options.sides.map((s) => (
                      <option key={s} value={s}>
                        {SIDE_LABEL[s]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-xs font-medium">
                  Down
                  <select
                    className={SELECT}
                    value={String(filter.down)}
                    onChange={(e) =>
                      setFilter({
                        ...filter,
                        down: e.target.value === 'all' ? 'all' : Number(e.target.value),
                      })
                    }
                  >
                    <option value="all">All</option>
                    {options.downs.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-xs font-medium">
                  Formation
                  <select
                    className={SELECT}
                    value={filter.formation}
                    onChange={(e) => setFilter({ ...filter, formation: e.target.value })}
                  >
                    <option value="all">All</option>
                    {options.formations.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {files != null ? (
                <div className="grid gap-1.5 rounded-lg border px-2.5 py-2">
                  {autoRun.running ? (
                    <Button size="sm" variant="outline" onClick={autoRun.stop}>
                      <Loader2 className="animate-spin" /> Stop charting
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      disabled={savedCharts == null && savedError == null}
                      onClick={() => void autoRun.runAll(left.length > 0 ? left : undefined)}
                    >
                      <Sparkles />{' '}
                      {left.length === 0
                        ? 'Chart all again'
                        : left.length < clips.length
                          ? `Chart the other ${left.length}`
                          : 'Chart every play'}
                    </Button>
                  )}
                  {autoDone + autoNeeds + autoSkipped > 0 || autoRun.running ? (
                    <p className="text-xs text-muted-foreground tabular-nums" role="status">
                      {autoDone} charted with no taps · {autoNeeds} need a tap
                      {autoSkipped ? ` · ${autoSkipped} skipped (special teams or no play)` : ''}
                      {autoCheck ? ` · ${autoCheck} to check` : ''}
                      {autoRun.running ? '. Keep this page open while it charts.' : ''}
                    </p>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Starts by itself when the clips open: finds the snap, field, players,
                      formation, routes and play type on every play. Keep this page open while it
                      runs; if you close it, it picks up with the plays it hasn&apos;t done the next
                      time you open the game.
                      {colors
                        ? ''
                        : ' Jersey colours from loading the game help it tell the teams apart.'}
                    </p>
                  )}
                  {autoUnsaved > 0 ? (
                    <p role="alert" className="text-xs text-destructive">
                      {autoUnsaved} charted but not saved. They run again next time you open the
                      clips.
                    </p>
                  ) : null}
                  {autoRun.status.size > 0 && !autoRun.running ? (
                    <Button size="sm" variant="ghost" onClick={saveAutoResults}>
                      <Download /> Save results
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {aiTest && files != null ? (
                <AiTestPanel
                  gameId={gameId}
                  gameTitle={game?.title ?? 'game'}
                  clips={clips}
                  clip={clip}
                  status={autoRun.status}
                  fileFor={wideFile}
                />
              ) : null}
              <p className="text-xs text-muted-foreground tabular-nums">
                {shown.length} of {clips.length} plays · {autoDone} auto-charted ·{' '}
                {clips.filter((c) => c.playId).length} saved to the playbook
              </p>
              {savedError ? (
                <p role="alert" className="text-xs text-destructive">
                  {savedError} Reload to see the plays already charted.
                </p>
              ) : null}
              {taps.hand.plays + taps.tracked.plays > 0 ? (
                <p className="text-xs text-muted-foreground tabular-nums" data-testid="tap-stats">
                  Taps per play (median):{' '}
                  {taps.hand.median != null
                    ? `by hand ${taps.hand.median} (${taps.hand.plays})`
                    : ''}
                  {taps.hand.median != null && taps.tracked.median != null ? ' · ' : ''}
                  {taps.tracked.median != null
                    ? `tracked ${taps.tracked.median} (${taps.tracked.plays})`
                    : ''}
                </p>
              ) : null}
              <ul className="grid max-h-56 min-h-0 content-start gap-1 overflow-y-auto overscroll-contain pr-1 @2xl:max-h-none @2xl:flex-1">
                {shown.map((c) => {
                  const active = c.id === clip?.id
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        aria-current={active ? 'true' : undefined}
                        onClick={() => setClipId(c.id)}
                        className={cn(
                          'grid w-full gap-0.5 rounded-lg border px-2.5 py-1.5 text-left text-sm',
                          active ? 'border-primary bg-primary/10' : 'hover:bg-muted',
                        )}
                      >
                        <span className="flex items-center justify-between gap-2 font-medium">
                          Play {c.playNumber ?? '?'}
                          {c.playId ? (
                            <CheckCircle2 className="size-4 text-primary" aria-label="Charted" />
                          ) : (
                            <AutoBadge mark={marks.get(c.id)} />
                          )}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {[situation(c), c.formation].filter(Boolean).join(' · ') ||
                            'No breakdown'}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </aside>

            {clip == null ? (
              <>
                <section aria-label="Clip" className="min-w-0">
                  <p className="text-sm text-muted-foreground">No plays match these filters.</p>
                </section>
                <section aria-label="Chart" className="min-w-0" />
              </>
            ) : (
              <ClipWorkspace
                key={`${clip.id}:${templates.loaded ? 1 : 0}`}
                clip={clip}
                files={files == null ? null : clipFiles}
                dropzone={
                  <div
                    onDragOver={(e) => {
                      e.preventDefault()
                      setDragging(true)
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={onDrop}
                    className={cn(
                      'grid min-h-60 grid-cols-1 content-center gap-3 rounded-xl border border-dashed bg-card p-4 text-center',
                      dragging && 'border-primary bg-primary/5',
                    )}
                  >
                    <p className="text-sm font-medium">
                      Open this game’s Hudl export to play its clips
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Drop the zip or its folder. The clips are read on this computer and never
                      uploaded.
                    </p>
                    <div className="flex flex-wrap justify-center gap-2">
                      <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90">
                        <FileArchive className="size-4" /> Choose zip
                        <input
                          type="file"
                          accept=".zip,application/zip"
                          className="sr-only"
                          disabled={opening}
                          onChange={(e) => {
                            const zip = e.target.files?.[0]
                            e.target.value = ''
                            if (zip)
                              void open(async () => ({
                                files: await filesFromZip(zip),
                                name: zip.name,
                              }))
                          }}
                        />
                      </label>
                      <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-control bg-background px-3 text-sm font-medium hover:bg-muted">
                        <FolderOpen className="size-4" /> Choose folder
                        <input
                          type="file"
                          className="sr-only"
                          disabled={opening}
                          {...{ webkitdirectory: '' }}
                          onChange={(e) => {
                            const list = [...(e.target.files ?? [])]
                            e.target.value = ''
                            const folder = list[0]?.webkitRelativePath.split('/')[0] ?? ''
                            if (list.length)
                              void open(async () => ({
                                files: filesFromFolder(list),
                                name: folder,
                              }))
                          }}
                        />
                      </label>
                    </div>
                    {opening ? <p className="text-xs text-muted-foreground">Reading…</p> : null}
                    {openError ? (
                      <p role="alert" className="text-sm text-destructive">
                        {openError}
                      </p>
                    ) : null}
                  </div>
                }
                snapBusy={snapBusy}
                snapError={snapError}
                onSnap={(ms, by) => void saveSnap(clip, ms, by)}
                teamId={teamId}
                demo={demo}
                templates={templates.templates}
                folders={folders}
                onCharted={(playId) => updateClip(clip.id, { playId })}
                auto={autoRun.status.get(clip.id)}
                colors={colors}
                hashRule={hashRule}
                onTapsRecorded={() => setTaps(tapStats(readTapLog()))}
                onStepClip={(dir) => {
                  const next = shown[shown.findIndex((c) => c.id === clip.id) + dir]
                  if (next != null && shown.some((c) => c.id === clip.id)) setClipId(next.id)
                }}
              />
            )}
          </div>
        </div>
      )}
    </CoachLayout>
  )
}

/**
 * One clip's player, its "Track this play" panel and its editor: two columns of the page's grid
 * that share the clip's tracking state. Keyed by clip, so switching clips starts fresh.
 */
function ClipWorkspace({
  clip,
  files,
  dropzone,
  snapBusy,
  snapError,
  onSnap,
  teamId,
  demo,
  templates,
  folders,
  onCharted,
  onTapsRecorded,
  auto,
  colors,
  hashRule,
  onStepClip,
}: {
  clip: ChartClip
  /** The local file per angle, or null until the export is opened. */
  files: ReadonlyMap<string, ExportFile> | null
  dropzone: ReactNode
  snapBusy: boolean
  snapError: string | null
  /** `by` says who set it: the coach's own tap, or the film. */
  onSnap: (snapMs: number | null, by: 'coach' | 'auto') => void
  teamId: string | null
  demo: boolean
  templates: readonly FormationTemplate[]
  folders: readonly Folder[]
  onCharted: (playId: string) => void
  onTapsRecorded: () => void
  auto?: AutoStatus | undefined
  colors?: TeamColors | null
  hashRule: HashRule
  /** The clip above or below this one in the filtered list. */
  onStepClip: (dir: -1 | 1) => void
}) {
  const controls = useRef<ClipControls | null>(null)
  // Every press while charting this clip, for the taps-per-play measure (#106).
  const taps = useRef(0)
  const count = () => {
    taps.current += 1
  }
  const [media, setMedia] = useState<ClipMedia | null>(null)
  const [time, setTime] = useState(0)
  const [tracked, setTracked] = useState<TrackedPlay | null>(null)
  const tracking = useClipTracking({
    clip,
    media,
    time,
    controls,
    teamId,
    demo,
    templates,
    onTracked: setTracked,
    onSnap: (ms) => onSnap(ms, 'auto'),
    auto,
    colors: colors ?? null,
    defaultHashRule: hashRule,
  })

  return (
    <>
      <section
        aria-label="Clip"
        className="grid min-w-0 grid-cols-1 gap-3"
        onPointerDownCapture={count}
      >
        {files == null ? (
          dropzone
        ) : (
          <>
            <h2 className="text-base font-semibold">
              Play {clip.playNumber ?? '?'}
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {[clip.side ? SIDE_LABEL[clip.side] : null, situation(clip), clip.formation]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </h2>
            <ClipPlayer
              clip={clip}
              files={files}
              snapBusy={snapBusy}
              onSnap={(ms) => onSnap(ms, 'coach')}
              overlay={tracking.overlay}
              controls={controls}
              onMedia={setMedia}
              onTime={setTime}
              onStepClip={onStepClip}
            />
            {snapError ? (
              <p role="alert" className="text-sm text-destructive">
                {snapError}
              </p>
            ) : null}
            {tracking.panel}
          </>
        )}
      </section>

      <section aria-label="Chart" className="min-w-0" onPointerDownCapture={count}>
        <ChartEditor
          clip={clip}
          teamId={teamId}
          demo={demo}
          templates={templates}
          folders={folders}
          onCharted={onCharted}
          tracked={tracked}
          clipTime={time}
          onSeek={(t) => controls.current?.seek(t)}
          onSaved={() => {
            recordTaps({ clipId: clip.id, mode: tracked ? 'tracked' : 'hand', taps: taps.current })
            taps.current = 0
            onTapsRecorded()
          }}
        />
      </section>
    </>
  )
}

function AutoBadge({ mark }: { mark: AutoMark | undefined }) {
  if (mark == null) return null
  if (mark === 'busy')
    return <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Charting" />
  if (mark === 'kick') return <span className="text-xs text-muted-foreground">Special teams</span>
  if (mark === 'noplay') return <span className="text-xs text-muted-foreground">No play</span>
  if (mark === 'charted')
    return <Sparkles className="size-4 text-primary" aria-label="Charted for you, check it" />
  const label = {
    check: 'Charted, check the flag',
    unsaved: 'Charted, but not saved',
    needs: 'Needs a tap',
    failed: 'Charting failed',
  }[mark]
  return <CircleAlert className="size-4 text-amber-600" aria-label={label} />
}
