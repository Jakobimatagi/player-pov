import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useSyncExternalStore } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router'
import { canEditSide, SIDE_LABEL } from '../auth/sides'
import type { StaffSide } from '../data/database.types'
import { Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { CoachLayout } from '../app/CoachLayout'
import { getAuthSnap, startAuth, subscribeAuth } from '../auth/session'
import type { PlayRow } from '../data/plays'
import {
  archiveFolder,
  createFolder,
  createPlay,
  deletePlay,
  fileInFolder,
  listArchivedPlays,
  listFolders,
  listPlays,
  removeFromFolder,
  renameFolder,
  renamePlay,
  restorePlay,
  setFolderFormation,
} from '../data/plays'
import { OFFENSE_PRESETS } from '../diagram/presets'
import { baseAlignmentTemplates, templateIdOf, templateKey } from '../diagram/templates'
import { useFormationTemplates } from '../diagram/useFormationTemplates'
import { supabase } from '../data/supabase'
import {
  afterRestore,
  DEMO_ARCHIVED,
  DEMO_FOLDERS,
  DEMO_LINKS,
  DEMO_ASSIGNMENTS,
  DEMO_PLAYS,
  DEMO_TEAM_PLAYERS,
  honorDemoRoster,
  listStatus,
  visiblePlays,
} from './archive'
import {
  assignedSummary,
  createAssignment,
  deleteAssignment,
  listAssignments,
  type Assignment,
} from '../data/assignments'
import type { PositionGroup } from '../data/database.types'
import { listTeamPlayers, type TeamPlayer } from '../data/slots'
import { AssignPanel } from './AssignPanel'
import {
  createScoutPack,
  createScoutTask,
  deleteScoutTask,
  listPacks,
  listScoutTasks,
  listStaff,
  loadMyGroups,
  setScoutTaskStatus,
  type StaffMember,
} from '../data/scoutTasks'
import { DEMO_HEAD_COACH, DEMO_PACK_FOLDERS, DEMO_PACKS, DEMO_STAFF, DEMO_TASKS } from './scoutDemo'
import {
  canDelegate,
  canManageTask,
  canSetStatus,
  myCoveringTask,
  ownsFolder,
  packFolders,
  packOf,
  planPack,
  sectionState,
  type Pack,
  type PackInput,
  type ScoutTask,
} from './scoutPacks'
import {
  NewScoutPackForm,
  PackBoard,
  type BoardSection,
  type DelegateInput,
} from './ScoutPackPanels'
import type { PositionGroup as RoomGroup, ScoutTaskStatus } from '../data/database.types'
import '../diagram/diagram.css'
import { AddPlaysPanel, GeneratePlaybookPanel, NewFolderForm, type AddMode } from './FolderForms'
import { findTemplate } from './playbooks'
import { findStarter, STARTERS } from './starters'
import {
  breadcrumb,
  canAddSubfolder,
  childFolders,
  subtreeIds,
  effectiveSide,
  matchesSide,
  type SideFilter,
  defaultKind,
  effectiveFormation,
  folderNameError,
  KIND_LABEL,
  liveFolders,
  playIdsIn,
  playNameError,
  subtreePlayCount,
  type Folder,
  type FolderKind,
  type FolderLink,
} from './folders'
import { blankPlay, nameFromFile, parsePlayUpload, type NewPlay } from './newPlays'
import { accountLabel } from '@/lib/account'
import { rememberPlayOrder } from '../play/playOrder'

type Panel =
  | { kind: 'folder' }
  | { kind: 'add'; mode: AddMode }
  | { kind: 'generate' }
  | { kind: 'assign'; folderId: string }
  | { kind: 'pack' }
  | null

function useAuth() {
  return useSyncExternalStore(subscribeAuth, getAuthSnap, getAuthSnap)
}

// Konva is heavy, so the thumbnails load only when a playbook is opened.
const DiagramStrip = lazy(() =>
  import('./DiagramStrip').then((module) => ({ default: module.DiagramStrip })),
)

let demoSerial = 0

/** Ids for rows made in the no-backend demo. */
function demoId(): string {
  demoSerial += 1
  return `demo-${demoSerial}`
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.length > 0 ? error.message : fallback
}

function FolderGlyph({ kind }: { kind: FolderKind }) {
  return (
    <svg className="folder-glyph" data-kind={kind} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6l2 2.2h8.4A1.5 1.5 0 0 1 21 8.7v9.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" />
    </svg>
  )
}

export function PlaybookPage() {
  const snap = useAuth()
  const [params, setParams] = useSearchParams()
  const fixture =
    supabase == null || honorDemoRoster(params.get('roster'), supabase != null, import.meta.env.DEV)
  const playerView =
    params.get('roster') === 'player' || (supabase != null && snap.role === 'player')
  const staff = !playerView && (fixture || snap.role === 'head_coach' || snap.role === 'coach')
  const folderId = params.get('folder')
  const [sidePick, setSidePick] = useState<SideFilter | null>(null)

  const [plays, setPlays] = useState<PlayRow[]>(() =>
    fixture
      ? DEMO_PLAYS.filter((play) =>
          playerView
            ? DEMO_LINKS.some((link) => link.folderId === 'base' && link.playId === play.id)
            : true,
        )
      : [],
  )
  const [archived, setArchived] = useState<PlayRow[]>(() => (fixture && staff ? DEMO_ARCHIVED : []))
  const [folders, setFolders] = useState<Folder[]>(() =>
    fixture
      ? playerView
        ? DEMO_FOLDERS.filter((f) => f.id === 'base')
        : [...DEMO_FOLDERS, ...DEMO_PACK_FOLDERS]
      : [],
  )
  const demoStaff = fixture && !playerView
  const [tasks, setTasks] = useState<ScoutTask[]>(() => (demoStaff ? DEMO_TASKS : []))
  const [packs, setPacks] = useState<Pack[]>(() => (demoStaff ? DEMO_PACKS : []))
  const [staffList, setStaffList] = useState<StaffMember[]>(() => (demoStaff ? DEMO_STAFF : []))
  const [myGroups, setMyGroups] = useState<RoomGroup[]>([])
  const [links, setLinks] = useState<FolderLink[]>(fixture ? DEMO_LINKS : [])
  const [assignments, setAssignments] = useState<Assignment[]>(() =>
    fixture && !playerView ? DEMO_ASSIGNMENTS : [],
  )
  const [teamPlayers, setTeamPlayers] = useState<TeamPlayer[]>(() =>
    fixture && !playerView ? DEMO_TEAM_PLAYERS : [],
  )
  const [list, setList] = useState<'active' | 'archived'>('active')
  const [search, setSearch] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [panel, setPanel] = useState<Panel>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [settledKey, setSettledKey] = useState<string | null>(null)
  // The team's saved offense formations, offered as a base alignment after the built-ins.
  const formationTemplates = useFormationTemplates(
    staff && !fixture ? snap.teamId : null,
    staff && fixture,
  )
  const viewingArchived = staff && list === 'archived'
  const fetchKey =
    fixture || supabase == null || snap.session == null || snap.teamId == null
      ? null
      : `${snap.teamId}\0${staff ? '1' : '0'}`
  const loading = !fixture && (fetchKey == null || fetchKey !== settledKey)

  const live = useMemo(() => liveFolders(folders), [folders])
  const liveIds = useMemo(() => new Set(live.map((folder) => folder.id)), [live])
  const current = folderId != null && liveIds.has(folderId) ? folderId : null
  const path = breadcrumb(live, current)
  const here = path[path.length - 1] ?? null

  const refresh = useCallback(async () => {
    if (supabase == null || snap.teamId == null) return
    const teamId = snap.teamId
    const userId = snap.session?.user.id ?? null
    const [nextPlays, tree, nextArchived, nextAssignments, nextPlayers] = await Promise.all([
      listPlays(teamId),
      listFolders(teamId),
      staff ? listArchivedPlays(teamId) : Promise.resolve([] as PlayRow[]),
      staff ? listAssignments(teamId) : Promise.resolve([] as Assignment[]),
      staff ? listTeamPlayers(teamId).catch(() => [] as TeamPlayer[]) : Promise.resolve([]),
    ])
    // Scout packs are staff-only. A failure here leaves the rest of the page working.
    const [nextTasks, nextPacks, nextStaff, nextGroups] = staff
      ? await Promise.all([
          listScoutTasks(teamId).catch(() => [] as ScoutTask[]),
          listPacks(teamId).catch(() => [] as Pack[]),
          listStaff(teamId).catch(() => [] as StaffMember[]),
          userId == null
            ? Promise.resolve([] as RoomGroup[])
            : loadMyGroups(teamId, userId).catch(() => [] as RoomGroup[]),
        ])
      : [[] as ScoutTask[], [] as Pack[], [] as StaffMember[], [] as RoomGroup[]]
    setTasks(nextTasks)
    setPacks(nextPacks)
    setStaffList(nextStaff)
    setMyGroups(nextGroups)
    setPlays(nextPlays)
    setFolders(tree.folders)
    setLinks(tree.links)
    setArchived(nextArchived)
    setAssignments(nextAssignments)
    setTeamPlayers(nextPlayers)
  }, [snap.teamId, snap.session?.user.id, staff])

  useEffect(() => {
    startAuth()
  }, [])

  useEffect(() => {
    if (fetchKey == null) return
    let dead = false
    const key = fetchKey
    void (async () => {
      try {
        await refresh()
      } catch (error) {
        if (!dead) setNotice(errorText(error, 'Could not load plays'))
      } finally {
        if (!dead) setSettledKey(key)
      }
    })()
    return () => {
      dead = true
    }
  }, [fetchKey, refresh])

  const role = snap.role
  const mySide = snap.side
  const sideFilter: SideFilter = sidePick ?? mySide ?? 'all'
  const canEdit = (side: StaffSide | null) =>
    fixture || canEditSide(role, mySide, side, snap.specialCoordinator)
  const hereSide = effectiveSide(live, current)
  const me = fixture ? DEMO_HEAD_COACH : { userId: snap.session?.user.id ?? null, groups: myGroups }
  /** A scout task on this folder or above it: edit rights whatever the side (app.owns_section). */
  const owns = (id: string | null) => staff && ownsFolder(live, tasks, me, id)
  const editHere = staff && (canEdit(hereSide) || owns(current))
  const herePack = staff ? packOf(live, packs, current) : null
  const packSides: (StaffSide | null)[] =
    fixture || role === 'head_coach' || mySide == null
      ? ['defense', 'offense', 'special', null]
      : [mySide, null]
  /** Starter books this coach may generate here: the folder's side, or any side they edit. */
  const starters = STARTERS.filter(
    (starter) => (hereSide == null || hereSide === starter.side) && canEdit(starter.side),
  )
  const newFolderSides: (StaffSide | null)[] =
    current != null
      ? []
      : fixture || role === 'head_coach' || mySide == null
        ? ['offense', 'defense', 'special', null]
        : mySide === 'special' || snap.specialCoordinator
          ? [mySide, null]
          : [mySide, 'special', null]

  if (!fixture && snap.ready && snap.session == null) {
    return <Navigate to="/login?next=/playbook" replace />
  }

  function openFolder(next: string | null) {
    const nextParams = new URLSearchParams(params)
    if (next == null) nextParams.delete('folder')
    else nextParams.set('folder', next)
    setParams(nextParams)
    setList('active')
    setPanel(null)
    setRenaming(null)
    setConfirmDelete(null)
    setNotice(null)
    setSuccess(null)
  }

  function done(text: string) {
    setNotice(null)
    setSuccess(text)
  }

  function failed(error: unknown, fallback: string) {
    setSuccess(null)
    setNotice(errorText(error, fallback))
  }

  const searching = search.trim().length > 0
  const folderPlayIds = playIdsIn(
    links,
    current,
    plays.map((play) => play.id),
    liveIds,
  )
  const shown = viewingArchived
    ? visiblePlays({ staff, list, active: plays, archived, search })
    : searching
      ? visiblePlays({ staff, list: 'active', active: plays, archived, search })
      : plays.filter((play) => folderPlayIds.has(play.id))
  const subfolders =
    viewingArchived || searching
      ? []
      : childFolders(live, current).filter(
          (folder) => current != null || matchesSide(live, folder, sideFilter),
        )
  const status =
    subfolders.length > 0
      ? null
      : listStatus({ loading, count: shown.length, archived: viewingArchived })
  const emptyFolder = status === 'No plays' && current != null ? 'This folder is empty' : status

  async function changeBaseFormation(folder: Folder, value: string) {
    const next = value === '' ? null : value
    if (!fixture) {
      try {
        await setFolderFormation(folder.id, next)
      } catch (error) {
        failed(error, 'Could not change the base alignment')
        return
      }
    }
    // The demo has no database, so the draw page reads the demo folders: keep them in step.
    if (fixture) {
      const demo = DEMO_FOLDERS.find((row) => row.id === folder.id)
      if (demo != null) demo.baseFormation = next
    }
    setFolders((rows) =>
      rows.map((row) => (row.id === folder.id ? { ...row, baseFormation: next } : row)),
    )
    done(next == null ? 'Base alignment cleared' : 'Base alignment saved')
  }

  async function commitRename(playId: string) {
    const name = draftName.trim()
    const problem = playNameError(name)
    if (problem != null) {
      setNotice(problem)
      return
    }
    if (!fixture) {
      try {
        await renamePlay(playId, name)
      } catch (error) {
        failed(error, 'Rename failed')
        return
      }
    }
    setPlays((rows) => rows.map((play) => (play.id === playId ? { ...play, name } : play)))
    setRenaming(null)
    setNotice(null)
    setSuccess(null)
  }

  /** Close a rename form without saving, and drop any complaint about the draft name. */
  function cancelRename() {
    setRenaming(null)
    setNotice(null)
  }

  async function commitFolderRename(id: string) {
    const name = draftName.trim()
    const problem = folderNameError(name)
    if (problem != null) {
      setNotice(problem)
      return
    }
    if (!fixture) {
      try {
        await renameFolder(id, name)
      } catch (error) {
        failed(error, 'Rename failed')
        return
      }
    }
    setFolders((rows) => rows.map((folder) => (folder.id === id ? { ...folder, name } : folder)))
    setRenaming(null)
    setNotice(null)
    setSuccess(null)
  }

  async function commitDelete(playId: string) {
    if (!fixture) {
      try {
        await deletePlay(playId)
      } catch (error) {
        failed(error, 'Delete failed')
        return
      }
    }
    const removed = plays.find((play) => play.id === playId)
    setPlays((rows) => rows.filter((play) => play.id !== playId))
    if (removed != null && staff) {
      setArchived((rows) => [...rows, removed].sort((a, b) => a.name.localeCompare(b.name)))
    }
    setNotice(null)
    setSuccess(null)
  }

  async function commitFolderDelete(folder: Folder) {
    if (!fixture) {
      try {
        await archiveFolder(folder.id)
      } catch (error) {
        failed(error, 'Delete failed')
        return
      }
    }
    setFolders((rows) =>
      rows.map((row) => (row.id === folder.id ? { ...row, archived: true } : row)),
    )
    setConfirmDelete(null)
    done(`${folder.name} deleted. Its plays are still in All plays.`)
  }

  async function commitRemove(playId: string) {
    if (current == null) return
    if (!fixture) {
      try {
        await removeFromFolder(current, playId)
      } catch (error) {
        failed(error, 'Could not remove the play')
        return
      }
    }
    setLinks((rows) =>
      rows.filter((link) => !(link.folderId === current && link.playId === playId)),
    )
    setNotice(null)
    setSuccess(null)
  }

  async function commitRestore(playId: string) {
    const view = { list, active: plays, archived, notice, success }
    if (!fixture) {
      try {
        await restorePlay(playId)
      } catch (error) {
        const next = afterRestore(view, playId, error)
        setNotice(next.notice)
        setSuccess(next.success)
        return
      }
    }
    const next = afterRestore(view, playId, null)
    setPlays(next.active)
    setArchived(next.archived)
    setList(next.list)
    setNotice(next.notice)
    setSuccess(next.success)
  }

  async function createSubfolder(name: string, kind: FolderKind, picked: StaffSide | null) {
    const side = current == null ? picked : hereSide
    let folder: Folder
    if (fixture) {
      folder = { id: demoId(), name, parentId: current, kind, archived: false, side }
    } else {
      if (snap.teamId == null) throw new Error('No team')
      folder = await createFolder({ teamId: snap.teamId, name, parentId: current, kind, side })
    }
    setFolders((rows) => [...rows, folder])
    setPanel(null)
    done(`${name} created`)
  }

  async function addExisting(playIds: string[]) {
    if (current == null) return
    if (!fixture) await fileInFolder(current, playIds)
    setLinks((rows) => [...rows, ...playIds.map((playId) => ({ folderId: current, playId }))])
    setPanel(null)
    done(playIds.length === 1 ? 'Added 1 play' : `Added ${playIds.length} plays`)
  }

  async function saveNew(play: NewPlay, folderId: string | null = current): Promise<void> {
    if (fixture) {
      const id = demoId()
      const row: PlayRow = {
        id,
        team_id: 'demo',
        name: play.source.name,
        side: play.source.side,
        current_version: 1,
        default_look_id: null,
        updated_at: '2026-11-05T00:00:00.000Z',
        published_at: null,
      }
      setPlays((rows) => [...rows, row].sort((a, b) => a.name.localeCompare(b.name)))
      if (folderId != null) setLinks((rows) => [...rows, { folderId, playId: id }])
      return
    }
    if (snap.teamId == null) throw new Error('No team')
    await createPlay({ teamId: snap.teamId, folderId, play })
  }

  /** Files a starter playbook as a new folder here, one saved play per concept. */
  async function generate(templateId: string): Promise<void> {
    const template = findStarter(templateId)
    if (template == null) throw new Error('Unknown playbook')
    const plays = template.build()
    const baseFormation = findTemplate(templateId)?.formation ?? null
    let folder: Folder
    if (fixture) {
      folder = {
        id: demoId(),
        name: template.name,
        parentId: current,
        kind: 'playbook',
        archived: false,
        side: hereSide ?? template.side,
        baseFormation,
      }
    } else {
      if (snap.teamId == null) throw new Error('No team')
      folder = await createFolder({
        teamId: snap.teamId,
        name: template.name,
        parentId: current,
        kind: 'playbook',
        side: hereSide ?? template.side,
        baseFormation,
      })
    }
    setFolders((rows) => [...rows, folder])
    for (const play of plays) await saveNew(play, folder.id)
    if (!fixture) await refresh()
    setPanel(null)
    done(`${template.name} created with ${plays.length} plays`)
  }

  async function upload(files: File[]): Promise<string[]> {
    const problems: string[] = []
    let added = 0
    for (const file of files) {
      const parsed = parsePlayUpload(await file.text(), nameFromFile(file.name))
      if (!parsed.ok) {
        problems.push(`${file.name}: ${parsed.error}`)
        continue
      }
      try {
        await saveNew(parsed.play)
        added += 1
      } catch (error) {
        problems.push(`${file.name}: ${errorText(error, 'save failed')}`)
      }
    }
    if (!fixture && added > 0) await refresh()
    if (added > 0) done(added === 1 ? 'Uploaded 1 play' : `Uploaded ${added} plays`)
    return problems
  }

  async function addBlank(name: string) {
    await saveNew(blankPlay(name))
    if (!fixture) await refresh()
    done(`${name} created`)
  }

  async function assign(
    playbookId: string,
    input: { group: PositionGroup | null; userId: string | null; dueAt: string | null },
  ) {
    let row: Assignment
    if (fixture) {
      row = { id: demoId(), playbookId, ...input }
    } else {
      if (snap.teamId == null || snap.session == null) throw new Error('No team')
      row = await createAssignment({
        teamId: snap.teamId,
        playbookId,
        createdBy: snap.session.user.id,
        ...input,
      })
    }
    setAssignments((rows) => [...rows, row])
  }

  async function unassign(assignment: Assignment) {
    if (!fixture) await deleteAssignment(assignment.id)
    setAssignments((rows) => rows.filter((row) => row.id !== assignment.id))
  }

  async function createPack(input: PackInput) {
    const result = planPack(input)
    if (!result.ok) throw new Error(result.error)
    const plan = result.plan
    let packId: string
    if (fixture) {
      const made = packFolders(live, packs, plan, demoId)
      if (!made.ok) throw new Error(made.error)
      packId = made.pack.id
      setFolders((rows) => [...rows, ...made.added])
      setPacks((rows) => [...rows, { id: packId, week: plan.week }])
    } else {
      if (snap.teamId == null) throw new Error('No team')
      packId = await createScoutPack(snap.teamId, plan)
      await refresh()
    }
    openFolder(packId)
    done(`Scout pack for ${plan.opponent} created: ${plan.weekName}`)
  }

  function boardSections(pack: Pack): BoardSection[] {
    const path = breadcrumb(live, current).map((folder) => folder.id)
    const below = path.slice(path.indexOf(pack.id) + 1)
    const sections =
      below.length === 0
        ? childFolders(live, pack.id)
        : live.filter((folder) => folder.id === below[0])
    return sections.map((folder) => {
      const sideRights = canEdit(effectiveSide(live, folder.id))
      const inside = subtreeIds(live, folder.id)
      const playIds = new Set(
        links.filter((link) => inside.has(link.folderId)).map((link) => link.playId),
      )
      const inSection = plays.filter((play) => playIds.has(play.id))
      const own = tasks.filter((task) => task.folderId === folder.id)
      return {
        folder,
        state: sectionState(own, {
          total: inSection.length,
          published: inSection.filter((play) => play.published_at != null).length,
        }),
        tasks: own.map((task) => ({
          task,
          canSetStatus: canSetStatus(task, me, sideRights),
          canRemove: canManageTask(task, me, sideRights),
        })),
        playCount: inSection.length,
        canDelegate: canDelegate(sideRights, owns(folder.id)),
        canAssign: sideRights,
      }
    })
  }

  async function delegate(folderId: string, input: DelegateInput) {
    const sideRights = canEdit(effectiveSide(live, folderId))
    const parent = sideRights ? null : myCoveringTask(live, tasks, me, folderId)
    let row: ScoutTask
    if (fixture) {
      row = {
        id: demoId(),
        folderId,
        parentTaskId: parent?.id ?? null,
        ...input,
        status: 'todo',
        statusBy: null,
        statusAt: null,
        createdBy: me.userId,
      }
    } else {
      if (snap.teamId == null || snap.session == null) throw new Error('No team')
      row = await createScoutTask({
        teamId: snap.teamId,
        folderId,
        parentTaskId: parent?.id ?? null,
        ...input,
        createdBy: snap.session.user.id,
      })
    }
    setTasks((rows) => [...rows, row])
    done('Section delegated')
  }

  async function changeStatus(task: ScoutTask, status: ScoutTaskStatus) {
    const next = fixture
      ? { ...task, status, statusBy: me.userId, statusAt: new Date().toISOString() }
      : await setScoutTaskStatus(task.id, status)
    setTasks((rows) => rows.map((row) => (row.id === task.id ? next : row)))
  }

  async function removeTask(task: ScoutTask) {
    if (!fixture) await deleteScoutTask(task.id)
    setTasks((rows) => rows.filter((row) => row.id !== task.id))
  }

  const candidates = current == null ? [] : plays.filter((play) => !folderPlayIds.has(play.id))

  return (
    <CoachLayout
      title="Playbook"
      eyebrow={playerView ? undefined : 'Coach'}
      nav={!playerView}
      account={
        playerView ? 'Player' : accountLabel(snap.session?.user.email, fixture ? 'Coach Kim' : null)
      }
      className="playbook-page"
    >
      <div className="relative mb-4">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          aria-label="Search plays"
          placeholder="Search all plays"
          className="h-11 pl-9 text-base md:text-sm"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {staff ? (
        <div className="roster-filters" role="group" aria-label="Show">
          <button type="button" aria-pressed={!viewingArchived} onClick={() => setList('active')}>
            Folders
          </button>
          <button
            type="button"
            aria-pressed={viewingArchived}
            onClick={() => {
              setList('archived')
              setPanel(null)
              setRenaming(null)
            }}
          >
            Archived
          </button>
        </div>
      ) : null}

      {staff && !viewingArchived && !searching && current == null ? (
        <div className="roster-filters" role="group" aria-label="Side of the ball">
          {(['all', 'offense', 'defense', 'special'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={sideFilter === option}
              onClick={() => setSidePick(option)}
            >
              {option === 'all' ? 'All' : SIDE_LABEL[option]}
            </button>
          ))}
        </div>
      ) : null}

      {!viewingArchived && !searching ? (
        <nav className="folder-crumbs" aria-label="Folder path">
          <ol>
            <li>
              {current == null ? (
                <span aria-current="page">All plays</span>
              ) : (
                <button type="button" onClick={() => openFolder(null)}>
                  All plays
                </button>
              )}
            </li>
            {path.map((folder, index) => (
              <li key={folder.id}>
                {index === path.length - 1 ? (
                  <span aria-current="page">{folder.name}</span>
                ) : (
                  <button type="button" onClick={() => openFolder(folder.id)}>
                    {folder.name}
                  </button>
                )}
              </li>
            ))}
          </ol>
          {here != null ? (
            <span className="folder-kind" data-kind={here.kind}>
              {KIND_LABEL[here.kind]}
              {hereSide != null ? ` · ${SIDE_LABEL[hereSide]}` : ''}
            </span>
          ) : null}
        </nav>
      ) : null}

      {here != null &&
      editHere &&
      !viewingArchived &&
      here.kind === 'playbook' &&
      (hereSide == null || hereSide === 'offense') ? (
        <label className="base-alignment">
          <span>Base alignment</span>
          <select
            value={here.baseFormation ?? ''}
            onChange={(event) => void changeBaseFormation(here, event.target.value)}
          >
            <option value="">
              {effectiveFormation(live, here.id) != null ? 'Inherited' : 'Not set'}
            </option>
            <optgroup label="Built-in">
              {OFFENSE_PRESETS.map((preset) => (
                <option key={preset.key} value={preset.key}>
                  {preset.name}
                </option>
              ))}
            </optgroup>
            {baseAlignmentTemplates(formationTemplates.templates, here.baseFormation).length > 0 ? (
              <optgroup label="My formations">
                {baseAlignmentTemplates(formationTemplates.templates, here.baseFormation).map(
                  (template) => (
                    <option key={template.id} value={templateKey(template.id)}>
                      {template.archivedAt != null ? `${template.name} (deleted)` : template.name}
                    </option>
                  ),
                )}
              </optgroup>
            ) : templateIdOf(here.baseFormation) != null ? (
              // Not loaded yet, or another coach's view of a template we can't read.
              <option value={here.baseFormation ?? ''}>Saved formation</option>
            ) : null}
          </select>
        </label>
      ) : null}

      {editHere && !viewingArchived && !searching ? (
        <div className="folder-toolbar">
          {canAddSubfolder(live, current) ? (
            <button
              type="button"
              className="playbook-action"
              aria-expanded={panel?.kind === 'folder'}
              onClick={() => setPanel(panel?.kind === 'folder' ? null : { kind: 'folder' })}
            >
              New folder
            </button>
          ) : null}
          {herePack == null && (current == null || here?.kind === 'opponent') ? (
            <button
              type="button"
              className="playbook-action"
              aria-expanded={panel?.kind === 'pack'}
              onClick={() => setPanel(panel?.kind === 'pack' ? null : { kind: 'pack' })}
            >
              New scout pack
            </button>
          ) : null}
          {canAddSubfolder(live, current) && starters.length > 0 ? (
            <button
              type="button"
              className="playbook-action"
              aria-expanded={panel?.kind === 'generate'}
              onClick={() => setPanel(panel?.kind === 'generate' ? null : { kind: 'generate' })}
            >
              Generate playbook
            </button>
          ) : null}
          <button
            type="button"
            className="playbook-action primary"
            aria-expanded={panel?.kind === 'add'}
            onClick={() =>
              setPanel(
                panel?.kind === 'add'
                  ? null
                  : { kind: 'add', mode: current == null ? 'upload' : 'existing' },
              )
            }
          >
            Add plays
          </button>
        </div>
      ) : null}

      {panel?.kind === 'folder' ? (
        <NewFolderForm
          parentName={here?.name ?? null}
          initialKind={defaultKind(live, current)}
          sides={newFolderSides}
          initialSide={mySide ?? (sideFilter === 'all' ? null : sideFilter)}
          onCreate={createSubfolder}
          onCancel={() => setPanel(null)}
        />
      ) : null}
      {panel?.kind === 'pack' ? (
        <NewScoutPackForm sides={packSides} onCreate={createPack} onCancel={() => setPanel(null)} />
      ) : null}
      {herePack != null && !viewingArchived && !searching ? (
        <PackBoard
          title={herePack.id === current ? 'Pack board' : 'Section'}
          sections={boardSections(herePack)}
          staff={staffList}
          onOpen={openFolder}
          onDelegate={delegate}
          onStatus={changeStatus}
          onRemove={removeTask}
          onAssign={(folderId) => setPanel({ kind: 'assign', folderId })}
        />
      ) : null}
      {panel?.kind === 'generate' ? (
        <GeneratePlaybookPanel
          parentName={here?.name ?? null}
          templates={starters}
          onGenerate={generate}
          onCancel={() => setPanel(null)}
        />
      ) : null}
      {panel?.kind === 'assign'
        ? (() => {
            const folder = live.find((item) => item.id === panel.folderId)
            if (folder == null) return null
            const inside = subtreeIds(live, folder.id)
            const playIds = new Set(
              links.filter((link) => inside.has(link.folderId)).map((link) => link.playId),
            )
            const inFolder = plays.filter((play) => playIds.has(play.id))
            const above = breadcrumb(live, folder.id).slice(0, -1)
            return (
              <AssignPanel
                key={folder.id}
                folderName={folder.name}
                side={effectiveSide(live, folder.id)}
                own={assignments.filter((item) => item.playbookId === folder.id)}
                inherited={above.flatMap((parent) =>
                  assignments
                    .filter((item) => item.playbookId === parent.id)
                    .map((item) => ({ ...item, from: parent.name })),
                )}
                players={teamPlayers}
                playCount={inFolder.length}
                draftCount={inFolder.filter((play) => play.published_at == null).length}
                canEdit={canEdit(effectiveSide(live, folder.id))}
                onAssign={(input) => assign(folder.id, input)}
                onRemove={unassign}
                onClose={() => setPanel(null)}
              />
            )
          })()
        : null}
      {panel?.kind === 'add' ? (
        <AddPlaysPanel
          key={current ?? 'root'}
          folderName={here?.name ?? null}
          candidates={candidates}
          initialMode={panel.mode}
          onAddExisting={addExisting}
          onUpload={upload}
          onBlank={addBlank}
          onClose={() => setPanel(null)}
        />
      ) : null}

      {success ? (
        <p className="playbook-success" role="status">
          {success}
        </p>
      ) : null}
      {notice ? (
        <p className="auth-error" role="alert">
          {notice}
        </p>
      ) : null}

      {subfolders.length > 0 ? (
        <ul className="playbook-list folder-list" aria-label="Folders">
          {subfolders.map((folder) => (
            <li key={folder.id} className="playbook-row folder-row">
              {renaming === folder.id ? (
                <form
                  className="playbook-rename"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void commitFolderRename(folder.id)
                  }}
                >
                  <input
                    aria-label={`Name for ${folder.name}`}
                    value={draftName}
                    autoFocus
                    onChange={(event) => setDraftName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') cancelRename()
                    }}
                  />
                  <button type="submit" className="playbook-action">
                    Save name
                  </button>
                  <button type="button" className="playbook-action" onClick={cancelRename}>
                    Cancel
                  </button>
                </form>
              ) : confirmDelete === folder.id ? (
                <div className="folder-confirm" role="group" aria-label={`Delete ${folder.name}`}>
                  <span className="playbook-name">
                    Delete {folder.name} and its subfolders? Plays stay in All plays.
                  </span>
                  <span className="playbook-actions">
                    <button
                      type="button"
                      className="playbook-action danger"
                      onClick={() => void commitFolderDelete(folder)}
                    >
                      Delete folder
                    </button>
                    <button
                      type="button"
                      className="playbook-action"
                      onClick={() => setConfirmDelete(null)}
                    >
                      Cancel
                    </button>
                  </span>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    className="folder-open"
                    onClick={() => openFolder(folder.id)}
                  >
                    <FolderGlyph kind={folder.kind} />
                    <span className="playbook-name">{folder.name}</span>
                    <span className="folder-meta">
                      {(() => {
                        const side = effectiveSide(live, folder.id)
                        return side != null && current == null ? `${SIDE_LABEL[side]} · ` : ''
                      })()}
                      {folder.kind === 'opponent' ? 'Opponent · ' : ''}
                      {(() => {
                        const count = subtreePlayCount(live, links, folder.id)
                        return count === 1 ? '1 play' : `${count} plays`
                      })()}
                      {(() => {
                        const mine = assignments.filter((item) => item.playbookId === folder.id)
                        return staff && mine.length > 0
                          ? ` · Assigned: ${assignedSummary(mine, teamPlayers)}`
                          : ''
                      })()}
                    </span>
                  </button>
                  {staff && (canEdit(effectiveSide(live, folder.id)) || owns(folder.id)) ? (
                    <span className="playbook-actions">
                      {canEdit(effectiveSide(live, folder.id)) ? (
                        <button
                          type="button"
                          className="playbook-action"
                          aria-label={`Assign ${folder.name}`}
                          aria-expanded={panel?.kind === 'assign' && panel.folderId === folder.id}
                          onClick={() =>
                            setPanel(
                              panel?.kind === 'assign' && panel.folderId === folder.id
                                ? null
                                : { kind: 'assign', folderId: folder.id },
                            )
                          }
                        >
                          Assign
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="playbook-action"
                        aria-label={`Rename ${folder.name}`}
                        onClick={() => {
                          setRenaming(folder.id)
                          setDraftName(folder.name)
                        }}
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        className="playbook-action"
                        aria-label={`Delete ${folder.name}`}
                        onClick={() => setConfirmDelete(folder.id)}
                      >
                        Delete
                      </button>
                    </span>
                  ) : null}
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {emptyFolder ? <p className={loading ? 'loading-line' : undefined}>{emptyFolder}</p> : null}
      {current == null && !searching && !viewingArchived && shown.length > 0 ? (
        <h2 className="folder-heading">Not in a folder</h2>
      ) : null}
      <ul className="playbook-list" aria-label="Plays">
        {shown.map((play) => (
          <li key={play.id} className="playbook-row">
            <span className="playbook-name">
              {viewingArchived ? (
                play.name
              ) : (
                <Link
                  className="playbook-open"
                  to={`/plays/${play.id}`}
                  onClick={() => rememberPlayOrder(here?.name ?? 'Plays', shown)}
                >
                  {play.name}
                </Link>
              )}
              {staff && !viewingArchived ? (
                <span
                  className="play-state"
                  data-state={play.published_at != null ? 'published' : 'draft'}
                >
                  {play.published_at != null ? 'Published' : 'Draft'}
                </span>
              ) : null}
            </span>
            {renaming === play.id ? (
              <form
                className="playbook-rename"
                onSubmit={(event) => {
                  event.preventDefault()
                  void commitRename(play.id)
                }}
              >
                <input
                  aria-label={`Name for ${play.name}`}
                  value={draftName}
                  autoFocus
                  onChange={(event) => setDraftName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') cancelRename()
                  }}
                />
                <button type="submit" className="playbook-action">
                  Save name
                </button>
                <button type="button" className="playbook-action" onClick={cancelRename}>
                  Cancel
                </button>
              </form>
            ) : (
              <span className="playbook-actions">
                {staff && viewingArchived ? (
                  <button
                    type="button"
                    className="playbook-action"
                    aria-label={`Restore ${play.name}`}
                    onClick={() => void commitRestore(play.id)}
                  >
                    Restore
                  </button>
                ) : null}
                {staff && !viewingArchived ? (
                  <button
                    type="button"
                    className="playbook-action"
                    aria-label={`Rename ${play.name}`}
                    onClick={() => {
                      setRenaming(play.id)
                      setDraftName(play.name)
                    }}
                  >
                    Rename
                  </button>
                ) : null}
                {staff && !viewingArchived && !searching && current != null ? (
                  <button
                    type="button"
                    className="playbook-action"
                    aria-label={`Remove from folder: ${play.name}`}
                    onClick={() => void commitRemove(play.id)}
                  >
                    Remove from folder
                  </button>
                ) : null}
                {staff && !viewingArchived ? (
                  <button
                    type="button"
                    className="playbook-action"
                    aria-label={`Delete ${play.name}`}
                    onClick={() => void commitDelete(play.id)}
                  >
                    Delete
                  </button>
                ) : null}
              </span>
            )}
          </li>
        ))}
        {here != null &&
        here.kind === 'playbook' &&
        editHere &&
        !viewingArchived &&
        !searching &&
        (hereSide == null || hereSide === 'offense') ? (
          <li className="playbook-row play-add-card">
            <Link
              to={`/diagram?playbook=${here.id}${fixture && supabase != null ? '&roster=demo' : ''}`}
              aria-label={`Draw a new play in ${here.name}`}
              data-testid="draw-play-card"
            >
              <span className="play-add-plus" aria-hidden="true">
                +
              </span>
              <span>Draw a play</span>
            </Link>
          </li>
        ) : null}
      </ul>
      {staff && here != null && here.kind === 'playbook' && !viewingArchived && !searching ? (
        <Suspense fallback={null}>
          <DiagramStrip
            key={here.id}
            folderId={here.id}
            rosterQuery={fixture && supabase != null ? '&roster=demo' : ''}
            remote={!fixture}
          />
        </Suspense>
      ) : null}
    </CoachLayout>
  )
}
