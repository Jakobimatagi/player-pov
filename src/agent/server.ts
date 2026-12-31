import { agentDb, type Rpc } from './db'
import { AGENT_INSTRUCTIONS, callTool, toolList, type ToolContext } from './tools'

/**
 * The connector's HTTP side: who is calling, and where an agent signs in. The MCP protocol
 * itself is the official SDK's, wired up in supabase/functions/mcp/index.ts.
 */
export interface ConnectorConfig {
  /** The address coaches paste into their agent, e.g. https://www.schemehq.app/mcp. */
  resource: string
  /** Supabase Auth's issuer, e.g. https://<ref>.supabase.co/auth/v1. */
  issuer: string
  appUrl: string
}

export interface Caller {
  token: string
  clientId: string
}

/** Where an agent finds the sign-in page (RFC 9728), and what to call this connector. */
export function resourceMetadata(config: ConnectorConfig) {
  return {
    resource: config.resource,
    authorization_servers: [config.issuer],
    bearer_methods_supported: ['header'],
    scopes_supported: ['email'],
    resource_name: 'Scheme HQ',
  }
}

export const METADATA_PATH = '/oauth-protected-resource'

/** 401 with the pointer that starts an agent's sign-in. */
export function unauthorized(config: ConnectorConfig, stale: boolean): Response {
  const parts = [
    ...(stale ? ['error="invalid_token"'] : []),
    `resource_metadata="${config.resource}${METADATA_PATH}"`,
    'scope="email"',
  ]
  return Response.json(
    { error: stale ? 'invalid_token' : 'unauthorized' },
    { status: 401, headers: { 'WWW-Authenticate': `Bearer ${parts.join(', ')}` } },
  )
}

/** The claims inside a token. Only read once Supabase Auth has accepted the token. */
export function claimsOf(token: string): Record<string, unknown> {
  try {
    const body = token.split('.')[1] ?? ''
    const text = atob(body.replace(/-/g, '+').replace(/_/g, '/'))
    const claims = JSON.parse(text) as unknown
    return claims != null && typeof claims === 'object' ? (claims as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/**
 * Who is calling, or null. `verify` asks Supabase Auth, which refuses a token that is forged,
 * out of date or disconnected. A token without a client_id is a person's own app session and
 * was never meant for an agent, so it is refused too.
 */
export async function callerOf(
  request: Request,
  verify: (token: string) => Promise<boolean>,
): Promise<Caller | null> {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1]
  if (token == null) return null
  const clientId = claimsOf(token).client_id
  if (typeof clientId !== 'string' || clientId === '') return null
  return (await verify(token)) ? { token, clientId } : null
}

export interface ConnectorDeps {
  config: ConnectorConfig
  verify(token: string): Promise<boolean>
  /** Calls a database function as the caller. */
  rpcAs(token: string): Rpc
  /** Answers one MCP request with these tools (the SDK's transport). */
  mcp(request: Request, tools: BoundTools): Promise<Response>
  report(error: unknown): void
}

export interface BoundTools {
  instructions: string
  list(): ReturnType<typeof toolList>
  call(name: string, args: unknown): ReturnType<typeof callTool>
}

/** Biggest request we read. A full 22-player play with answers is well under this. */
export const MAX_BODY = 256 * 1024

export async function handleConnector(request: Request, deps: ConnectorDeps): Promise<Response> {
  const { config } = deps
  const path = new URL(request.url).pathname.replace(/\/+$/, '')
  if (request.method === 'GET' && path.endsWith(METADATA_PATH)) {
    return Response.json(resourceMetadata(config), {
      headers: { 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' },
    })
  }
  const caller = await callerOf(request, deps.verify)
  if (caller == null) return unauthorized(config, request.headers.has('Authorization'))
  // No stream to open and no session to end: every call stands alone.
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST' } })
  }
  const body = await request.text()
  if (body.length > MAX_BODY) return Response.json({ error: 'too large' }, { status: 413 })

  const context: ToolContext = {
    db: agentDb(deps.rpcAs(caller.token), deps.report),
    appUrl: config.appUrl,
  }
  return deps.mcp(new Request(request.url, { method: 'POST', headers: request.headers, body }), {
    instructions: AGENT_INSTRUCTIONS,
    list: toolList,
    call: (name, args) => callTool(name, args, context, deps.report),
  })
}
