import { describe, expect, it, vi } from 'vitest'
import type { AgentPlay } from '../src/agent/db'
import type { Rpc } from '../src/agent/db'
import { handleConnector, MAX_BODY, type ConnectorDeps } from '../src/agent/server'
import { agentDb } from '../src/agent/db'
import { AGENT_INSTRUCTIONS, callTool, toolList } from '../src/agent/tools'
import { compileChart } from '../src/editor/compileAdapter'

const TEAM = '00000000-0000-4000-8000-0000000000a1'
const PLAY = '10000000-0000-4000-8000-000000000001'
const FLOOD = {
  name: 'Trips Flood',
  formation: 'Gun Trips Right',
  against: 'Cover 3',
  players: [
    { slot: 'z', route: 'go' },
    { slot: 'h', route: 'corner', depth: 12 },
    { slot: 'x', steps: [{ up: 12 }, { up: 0, out: -10 }] },
  ],
  ball: { throw_to: 'h' },
}

/** A database that remembers one saved play. */
function fakeDb(teams = [{ team_id: TEAM, name: 'Varsity', agent_access: true }]) {
  const calls: [string, Record<string, unknown>][] = []
  let saved: AgentPlay | null = null
  const rpc: Rpc = (name, args) => {
    calls.push([name, args])
    const answer = (data: unknown) => Promise.resolve({ data, error: null })
    if (name === 'agent_teams') return answer(teams)
    if (name === 'agent_formations') return answer([])
    if (name === 'agent_play') return answer(saved)
    if (name === 'agent_save_draft') {
      const version = (saved?.version ?? 0) + 1
      saved = {
        id: PLAY,
        team_id: TEAM,
        name: String(args.p_name),
        side: 'offense',
        version,
        state: 'draft',
        source: args.p_source as AgentPlay['source'],
        look: args.p_look_source as AgentPlay['look'],
        answers: [],
      }
      return answer({ play_id: PLAY, version, state: 'draft' })
    }
    if (name === 'agent_playbook') {
      return Promise.resolve({ data: null, error: { code: 'PLAN1', message: 'Not turned on.' } })
    }
    return Promise.resolve({ data: null, error: { code: 'XX000', message: 'internal detail' } })
  }
  return { rpc, calls, saved: () => saved }
}

async function run(db: ReturnType<typeof fakeDb>, name: string, args: unknown = {}) {
  const report = vi.fn()
  const result = await callTool(
    name,
    args,
    { db: agentDb(db.rpc, report), appUrl: 'https://app.test' },
    report,
  )
  const text = result.content[0]!.text
  let value: unknown = text
  try {
    value = JSON.parse(text)
  } catch {
    // An error is plain words.
  }
  return { error: result.isError === true, text, value: value as Record<string, never>, report }
}

describe('connector tools', () => {
  it('offers no tool that publishes, deletes, assigns or invites', () => {
    const names = toolList().map((tool) => tool.name)
    expect(names).toEqual([
      'list_teams',
      'list_playbook',
      'list_formations',
      'get_play',
      'get_drawing',
      'get_depth_chart',
      'check_play',
      'save_draft_play',
      'change_draft_play',
      'save_position_answers',
    ])
    for (const tool of toolList()) {
      expect(tool.inputSchema.type, tool.name).toBe('object')
    }
    // Replacing what a coach wrote is marked, so an agent's app can ask first.
    const overwrites = toolList().filter((tool) => tool.annotations?.destructiveHint === true)
    expect(overwrites.map((tool) => tool.name)).toEqual(['save_position_answers'])
    expect(AGENT_INSTRUCTIONS.length).toBeGreaterThan(100)
  })

  it('checks a play without saving it', async () => {
    const db = fakeDb()
    const good = await run(db, 'check_play', { play: FLOOD })
    expect(good.value).toMatchObject({ ok: true })
    const bad = await run(db, 'check_play', { play: { ...FLOOD, formation: 'Wishbone' } })
    expect(bad.value).toMatchObject({ ok: false })
    expect(bad.text).toContain('Wishbone')
    expect(db.calls.some(([name]) => name.startsWith('agent_save'))).toBe(false)
  })

  it('saves a play the app can compile to the same thing', async () => {
    const db = fakeDb()
    const result = await run(db, 'save_draft_play', { play: FLOOD })
    expect(result.value).toMatchObject({ saved: true, play_id: PLAY })
    const args = db.calls.find(([name]) => name === 'agent_save_draft')![1]
    const again = compileChart(args.p_source as never, args.p_look_source as never)
    expect(again.errors).toEqual([])
    const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown
    expect(plain(again.play)).toEqual(plain(args.p_compiled))
  })

  it('changes one player and leaves the rest', async () => {
    const db = fakeDb()
    await run(db, 'save_draft_play', { play: FLOOD })
    const before = db.saved()!.source!.players
    const changed = await run(db, 'change_draft_play', {
      play_id: PLAY,
      version: 1,
      change: { players: [{ slot: 'z', route: 'post' }] },
    })
    expect(changed.value).toMatchObject({ version: 2 })
    const after = db.saved()!.source!.players
    expect(after.filter((p) => p.slot !== 'z')).toEqual(before.filter((p) => p.slot !== 'z'))
    expect(after.find((p) => p.slot === 'z')).not.toEqual(before.find((p) => p.slot === 'z'))
  })

  it('explains a refusal in plain words and keeps database text out', async () => {
    const seat = await run(fakeDb(), 'list_playbook')
    expect(seat.error).toBe(true)
    expect(seat.text).toBe('Not turned on.')
    const broken = await run(fakeDb(), 'get_depth_chart')
    expect(broken.error).toBe(true)
    expect(broken.text).not.toContain('internal detail')
    expect(broken.report).toHaveBeenCalled()
    expect((await run(fakeDb(), 'publish_play')).error).toBe(true)
    expect((await run(fakeDb(), 'get_play', { play_id: 'nope' })).error).toBe(true)
  })

  it('asks which team when a coach has two', async () => {
    const two = fakeDb([
      { team_id: TEAM, name: 'Varsity', agent_access: true },
      { team_id: PLAY, name: 'JV', agent_access: true },
    ])
    const result = await run(two, 'save_draft_play', { play: FLOOD })
    expect(result.error).toBe(true)
    expect(result.text).toContain('JV')
  })
})

describe('connector sign-in', () => {
  const token = (claims: object) =>
    `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`
  const mcp = vi.fn(() => Promise.resolve(new Response('ok')))
  const deps = (valid = true): ConnectorDeps => ({
    config: {
      resource: 'https://app.test/mcp',
      issuer: 'https://auth.test',
      appUrl: 'https://app.test',
    },
    verify: () => Promise.resolve(valid),
    rpcAs: () => fakeDb().rpc,
    mcp,
    report: vi.fn(),
  })
  const post = (auth?: string, body = '{}') =>
    new Request('https://x.test/mcp', {
      method: 'POST',
      body,
      headers: auth == null ? {} : { Authorization: `Bearer ${auth}` },
    })

  it('points an agent with no token at the sign-in page', async () => {
    const answer = await handleConnector(post(), deps())
    expect(answer.status).toBe(401)
    expect(answer.headers.get('WWW-Authenticate')).toContain(
      'resource_metadata="https://app.test/mcp/oauth-protected-resource"',
    )
    const meta = await handleConnector(
      new Request('https://x.test/mcp/oauth-protected-resource'),
      deps(),
    )
    expect(await meta.json()).toMatchObject({
      resource: 'https://app.test/mcp',
      authorization_servers: ['https://auth.test'],
    })
  })

  it('refuses an app session, a dead token and an oversized body', async () => {
    mcp.mockClear()
    expect((await handleConnector(post(token({ sub: 'a' })), deps())).status).toBe(401)
    expect((await handleConnector(post(token({ client_id: 'c' })), deps(false))).status).toBe(401)
    const big = post(token({ client_id: 'c' }), 'x'.repeat(MAX_BODY + 1))
    expect((await handleConnector(big, deps())).status).toBe(413)
    expect(mcp).not.toHaveBeenCalled()
  })

  it('answers an agent the coach allowed', async () => {
    expect((await handleConnector(post(token({ client_id: 'c' })), deps())).status).toBe(200)
  })
})
