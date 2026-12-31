import { authEndpoint, supabase } from './supabase'

/** An agent asking a coach to let it in. */
export interface AgentRequest {
  id: string
  /** The name the agent gave itself. Nobody has checked it. */
  name: string
  /** Where the coach is sent after answering, which is where the access goes. */
  redirectUri: string
  email: string
}

export interface ConnectedAgent {
  clientId: string
  name: string
  since: string
}

function client() {
  if (supabase == null) throw new Error('supabase is not configured')
  return supabase
}

/** The request, or where to go when this coach already said yes to this agent. */
export async function getAgentRequest(
  id: string,
): Promise<{ request: AgentRequest } | { redirect: string }> {
  const { data, error } = await client().auth.oauth.getAuthorizationDetails(id)
  if (error) throw error
  const done = (data as { redirect_url?: string }).redirect_url
  if (done != null) return { redirect: done }
  return {
    request: {
      id: data.authorization_id,
      // Auth answers with `name`; the library's type still says `client_name`.
      name: (data.client as { name?: string }).name ?? data.client.client_name ?? 'An agent',
      redirectUri: data.redirect_uri ?? '',
      email: data.user.email,
    },
  }
}

/** Send the coach's answer. Returns the agent's address to go back to. */
export async function answerAgentRequest(id: string, allow: boolean): Promise<string> {
  const oauth = client().auth.oauth
  const options = { skipBrowserRedirect: true }
  const { data, error } = allow
    ? await oauth.approveAuthorization(id, options)
    : await oauth.denyAuthorization(id, options)
  if (error) throw error
  return data.redirect_url
}

/** supabase-js has no method for these yet, so they go to Supabase Auth directly. */
async function grants(method: 'GET' | 'DELETE', query = ''): Promise<Response> {
  const { data } = await client().auth.getSession()
  if (authEndpoint == null || data.session == null) throw new Error('Log in again.')
  const answer = await fetch(`${authEndpoint.url}/user/oauth/grants${query}`, {
    method,
    headers: { apikey: authEndpoint.key, Authorization: `Bearer ${data.session.access_token}` },
  })
  if (!answer.ok) throw new Error('Could not reach your connected agents. Try again.')
  return answer
}

export async function listAgents(): Promise<ConnectedAgent[]> {
  const rows = (await (await grants('GET')).json()) as {
    client: { id: string; name: string }
    granted_at: string
  }[]
  return rows.map((row) => ({
    clientId: row.client.id,
    name: row.client.name,
    since: row.granted_at,
  }))
}

/** Ends the agent's access now: its tokens stop working and it has to ask again. */
export async function disconnectAgent(clientId: string): Promise<void> {
  await grants('DELETE', `?client_id=${encodeURIComponent(clientId)}`)
}

/** Whether this coach may connect an agent on this team. */
export async function hasAgentSeat(teamId: string, userId: string): Promise<boolean> {
  const { data, error } = await client()
    .from('agent_seats')
    .select('expires_at')
    .eq('team_id', teamId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data != null && (data.expires_at == null || Date.parse(data.expires_at) > Date.now())
}
