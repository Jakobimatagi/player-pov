/**
 * Coaches connecting their own AI agent (Claude, ChatGPT or any app that takes MCP
 * connectors). Off until the connector is live: the database migration, the mcp function and
 * Supabase Auth's OAuth server all have to be in place first. See scenarios/agents.md.
 */
export const isAgentsEnabled = (value: string | undefined) => value === 'true'

export const AGENTS_ENABLED = isAgentsEnabled(import.meta.env?.VITE_AGENTS_ENABLED)
