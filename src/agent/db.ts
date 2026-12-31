import type { LookSource, PlaySource } from '../play/sourceTypes'
import type { Json } from '../data/database.types'

/**
 * What the connector reads and saves. Every call is one `agent_*` database function
 * (supabase/migrations/20261231210000_agent_access.sql), run with the coach's own token, so
 * row-level security decides what comes back. There is no other way in.
 */
export interface AgentTeam {
  team_id: string
  name: string
  season: string | null
  role: 'head_coach' | 'coach'
  coordinates: string | null
  agent_access: boolean
  can_edit_offense: boolean
  can_edit_defense: boolean
}

export interface AgentPlaybook {
  folders: {
    id: string
    name: string
    parent_id: string | null
    kind: string
    side: string | null
    base_formation: string | null
  }[]
  plays: {
    id: string
    name: string
    side: 'offense' | 'defense'
    version: number | null
    state: 'draft' | 'published'
    folder_ids: string[]
  }[]
  drawings: { folder_id: string; drawing_id: string; name: string }[]
}

export interface AgentAnswers {
  slot: string
  alignment?: string | null
  assignment?: string | null
  adjustment?: string | null
  key_read?: string | null
  recognize?: string | null
  react?: string | null
  notes?: string | null
}

export interface AgentPlay {
  id: string
  team_id: string
  name: string
  side: 'offense' | 'defense'
  version: number | null
  state: 'draft' | 'published'
  source: PlaySource | null
  look: LookSource | null
  answers: (AgentAnswers & { side: string })[]
}

export interface AgentFormation {
  id: string
  name: string
  side: 'offense' | 'defense'
  spots: Json
}

export interface AgentRoster {
  players: { jersey: number; position: string | null; also_plays: string[] }[]
  without_jersey: number
  depth_chart: { slot: string; rank: number; jersey: number | null }[]
}

export interface SaveDraft {
  p_team: string
  p_play: string | null
  p_expected: number | null
  p_name: string
  p_source: PlaySource
  p_compiled: unknown
  p_checksum: string
  p_look_source: LookSource
  p_look_checksum: string
  p_folder: string | null
}

export interface AgentDb {
  teams(): Promise<AgentTeam[]>
  playbook(team: string): Promise<AgentPlaybook>
  play(id: string): Promise<AgentPlay>
  drawing(folder: string, drawing: string): Promise<unknown>
  formations(team: string): Promise<AgentFormation[]>
  roster(team: string): Promise<AgentRoster>
  saveDraft(input: SaveDraft): Promise<{ play_id: string; version: number; state: 'draft' }>
  saveAnswers(
    play: string,
    answers: AgentAnswers[],
    replace: boolean,
  ): Promise<{ positions_saved: number; kept: string[] }>
}

/** A refusal the agent should pass on to the coach. */
export class AgentError extends Error {}

/** Calls a Postgres function over the Data API. Supabase's client fits; so does a test. */
export type Rpc = (
  name: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>

/** Postgres and PostgREST codes whose message was written for the coach. */
const SPOKEN = new Set(['42501', 'PLAN1', 'P0002', '22023', '23514'])

function explain(error: { code?: string; message: string }): AgentError {
  if (error.code === 'PT409' || /version conflict/i.test(error.message)) {
    return new AgentError(
      'Someone changed this play since you read it. Call get_play again, then redo your change.',
    )
  }
  if (error.code === '22P02') return new AgentError('That id isn’t one Scheme HQ gave out.')
  if (error.code === '42501' && /row-level security/i.test(error.message)) {
    return new AgentError('This coach can’t change that side of the ball.')
  }
  if (error.code != null && SPOKEN.has(error.code)) return new AgentError(error.message)
  return new AgentError('Scheme HQ couldn’t do that just now. Try again in a minute.')
}

export function agentDb(rpc: Rpc, report: (error: unknown) => void = () => {}): AgentDb {
  async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await rpc(name, args)
    if (error != null) {
      // The code and message only: arguments hold a team's plays.
      report({ name, code: error.code, message: error.message })
      throw explain(error)
    }
    return data as T
  }
  return {
    teams: () => call('agent_teams'),
    playbook: (team) => call('agent_playbook', { p_team: team }),
    play: (id) => call('agent_play', { p_play: id }),
    drawing: (folder, drawing) => call('agent_drawing', { p_folder: folder, p_drawing: drawing }),
    formations: (team) => call('agent_formations', { p_team: team }),
    roster: (team) => call('agent_roster', { p_team: team }),
    saveDraft: (input) => call('agent_save_draft', { ...input }),
    saveAnswers: (play, answers, replace) =>
      call('agent_save_answers', { p_play: play, p_answers: answers, p_replace: replace }),
  }
}
