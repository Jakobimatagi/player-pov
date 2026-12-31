// The agent connector: an MCP server a coach adds to Claude, or any app that takes MCP
// connectors, to read their playbook and write draft plays. Setup is in scenarios/agents.md.
//
// connector.js is built from src/agent by `npm run build:connector`, so an agent's play goes
// through the same formations, route tree and compiler as the app. Build before deploying.
//
// Sign-in is Supabase Auth's OAuth server. Each call runs as the coach with their own token,
// and the database lets an agent's token reach the agent_* functions only. This function
// holds no service-role key and must never be given a reason to.
//
// Secrets: APP_URL (already set for billing) and MCP_URL, the address coaches paste
// (https://www.schemehq.app/mcp). SUPABASE_URL and SUPABASE_ANON_KEY are provided.
import { Server } from 'npm:@modelcontextprotocol/sdk@1.32.3/server/index.js'
import { WebStandardStreamableHTTPServerTransport } from 'npm:@modelcontextprotocol/sdk@1.32.3/server/webStandardStreamableHttp.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from 'npm:@modelcontextprotocol/sdk@1.32.3/types.js'
import { handleConnector } from './connector.js'

const trim = (value: string | undefined) => (value ?? '').replace(/\/$/, '')
const SUPABASE_URL = trim(Deno.env.get('SUPABASE_URL'))
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
const APP_URL = trim(Deno.env.get('APP_URL'))
// Agents see the public address of Auth. Locally that isn't the address this function uses.
const AUTH_ISSUER = trim(Deno.env.get('MCP_AUTH_ISSUER')) || `${SUPABASE_URL}/auth/v1`
const MCP_URL = trim(Deno.env.get('MCP_URL')) || `${SUPABASE_URL}/functions/v1/mcp`

const as = (token: string) => ({ apikey: ANON_KEY, Authorization: `Bearer ${token}` })

Deno.serve((request) =>
  handleConnector(request, {
    config: { resource: MCP_URL, issuer: AUTH_ISSUER, appUrl: APP_URL },
    // Auth checks the signature, the expiry and that the coach hasn't disconnected the agent.
    verify: async (token) => {
      const answer = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: as(token) })
      await answer.body?.cancel()
      return answer.ok
    },
    rpcAs: (token) => async (name, args) => {
      const answer = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
        method: 'POST',
        headers: { ...as(token), 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
      })
      const data = await answer.json().catch(() => null)
      if (answer.ok) return { data, error: null }
      return {
        data: null,
        error: { code: data?.code, message: data?.message ?? `HTTP ${answer.status}` },
      }
    },
    mcp: async (req, tools) => {
      const server = new Server(
        { name: 'scheme-hq', title: 'Scheme HQ', version: '1.0.0' },
        { capabilities: { tools: {} }, instructions: tools.instructions },
      )
      server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: tools.list() }))
      server.setRequestHandler(CallToolRequestSchema, (call) =>
        tools.call(call.params.name, call.params.arguments),
      )
      // Stateless, one JSON answer per request: Edge Functions keep nothing between calls.
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      })
      await server.connect(transport)
      return transport.handleRequest(req)
    },
    report: (error) => console.error('mcp', error),
  }),
)
