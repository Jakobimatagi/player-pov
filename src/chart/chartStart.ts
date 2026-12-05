/**
 * Where a play charted from a clip starts. The breakdown's formation (OFF FORM) is matched
 * against the team's formation templates, then the built-in presets and the formation
 * library. A match lines up the offense; no match starts from a blank 11-on-11. Pure.
 */
import { OFFENSE_PRESETS } from '../diagram/presets'
import { liveTemplates, templateLook, type FormationTemplate } from '../diagram/templates'
import type { FilmSide } from '../data/database.types'
import { FORMATION_LIBRARY } from '../formations/library'
import { COVER_2_LOOK } from '../play/cover2Look'
import type { LookPlayer, LookSource, PlaySource, SourcePlayer } from '../play/sourceTypes'
import { buildDefensePlay, DEFENSE_TEMPLATES } from '../playbook/defenseTemplates'
import { blankPlay } from '../playbook/newPlays'

/** Seconds of a fresh chart, like the starter play. */
const DURATION = 4
const SNAP_SECONDS = 0.35

export interface OffenseFormation {
  name: string
  players: LookPlayer[]
}

const WORDS: Record<string, string> = {
  rt: 'right',
  rgt: 'right',
  r: 'right',
  lt: 'left',
  lft: 'left',
  l: 'left',
  shotgun: 'gun',
  sg: 'gun',
}

/** Words the breakdown often leaves off ("Trips Rt" for "Gun Trips Right"). */
const OPTIONAL = new Set(['gun', 'formation', 'form'])

/** "Gun Trips Rt" → "gun trips right". */
export function normalizeFormation(name: string): string {
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((word) => WORDS[word] ?? word)
    .join(' ')
}

const loose = (normalized: string) =>
  normalized
    .split(' ')
    .filter((word) => !OPTIONAL.has(word))
    .join(' ')

/** Offense formations to match against: the team's live templates first, then built-ins. */
export function offenseFormations(templates: readonly FormationTemplate[]): OffenseFormation[] {
  const fromTemplate = (t: FormationTemplate): OffenseFormation | null => {
    const look = templateLook(t)
    return look == null ? null : { name: t.name, players: look.players }
  }
  const presets = OFFENSE_PRESETS.map((p) =>
    fromTemplate({
      id: p.key,
      side: 'offense',
      name: p.name,
      spots: [...p.spots],
      archivedAt: null,
    }),
  )
  return [
    ...liveTemplates(templates, 'offense').map(fromTemplate),
    ...presets,
    ...FORMATION_LIBRARY.map((look) => ({ name: look.name, players: look.players })),
  ].filter((f): f is OffenseFormation => f != null && f.players.length === 11)
}

/**
 * The formation the breakdown names: the same name first, then the same name without
 * "Gun" or "Formation". The earliest candidate wins, so a team template beats a built-in.
 */
export function matchFormation(
  breakdown: string | null | undefined,
  candidates: readonly OffenseFormation[],
): OffenseFormation | null {
  if (breakdown == null) return null
  const wanted = normalizeFormation(breakdown)
  if (wanted === '') return null
  const exact = candidates.find((c) => normalizeFormation(c.name) === wanted)
  if (exact) return exact
  const wantedLoose = loose(wanted)
  if (wantedLoose === '') return null
  return candidates.find((c) => loose(normalizeFormation(c.name)) === wantedLoose) ?? null
}

const alignOf = (player: LookPlayer) => ({ dx: player.align.dx, dy: player.align.dy })

function ballFor(players: readonly { slot: string; align: { dx: number } }[]): PlaySource['ball'] {
  const qb = players.find((p) => p.slot === 'qb')
  const center = players.find((p) => p.slot === 'c')
  const carrier = qb ?? center ?? players[0]
  if (qb != null && center != null && qb.align.dx < -3) {
    return {
      snap: 'shotgun',
      segments: [
        { kind: 'flight', t0: 0, t1: SNAP_SECONDS, from: 'c', to: 'qb', apex: 0.3 },
        { kind: 'carried', t0: SNAP_SECONDS, t1: DURATION, carrier: 'qb' },
      ],
    }
  }
  return {
    snap: 'under-center',
    segments:
      carrier == null ? [] : [{ kind: 'carried', t0: 0, t1: DURATION, carrier: carrier.slot }],
  }
}

export interface ChartStart {
  source: PlaySource
  look: LookSource
  /** The formation that set the alignment, or null for the blank 11-on-11. */
  formation: string | null
}

/**
 * The play a clip's chart opens with. Offense (and kicking, which has no formations yet)
 * charts our side as the offense; a defense clip charts our defense against the offense's
 * formation as the look.
 */
export function startChart(input: {
  name: string
  side: FilmSide | null
  formation: string | null
  templates: readonly FormationTemplate[]
}): ChartStart {
  const match = matchFormation(input.formation, offenseFormations(input.templates))
  const name = input.name.trim() || 'Charted play'

  if (input.side === 'defense') {
    const template = DEFENSE_TEMPLATES[0]!
    const call = template.plays[0]!
    const base = buildDefensePlay(template, call).source
    const source: PlaySource = {
      ...base,
      name,
      players: base.players.map((p) => ({ ...p, legs: [] })),
    }
    delete source.description
    delete source.defaultLookId
    const offense = match ?? {
      name: FORMATION_LIBRARY[0]!.name,
      players: FORMATION_LIBRARY[0]!.players,
    }
    const look: LookSource = {
      id: 'chart-offense',
      name: offense.name,
      side: 'offense',
      players: offense.players.map((p) => ({ ...p, align: alignOf(p), legs: [] })),
    }
    return { source, look, formation: match?.name ?? null }
  }

  const blank = blankPlay(name)
  if (match == null) {
    const source = { ...blank.source }
    delete source.defaultLookId
    return { source, look: blank.look, formation: null }
  }
  const players: SourcePlayer[] = match.players.map((p) => ({
    slot: p.slot,
    position: p.position,
    ...(p.jersey != null ? { jersey: p.jersey } : {}),
    face: 0,
    align: alignOf(p),
    legs: [],
  }))
  const source: PlaySource = {
    ...blank.source,
    formation: match.name,
    players,
    ball: ballFor(players),
    duration: DURATION,
  }
  delete source.defaultLookId
  return { source, look: COVER_2_LOOK, formation: match.name }
}
