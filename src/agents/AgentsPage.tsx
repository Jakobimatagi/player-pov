import { useEffect, useState, useSyncExternalStore } from 'react'
import { Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { getAuthSnap, startAuth, subscribeAuth } from '../auth/session'
import { disconnectAgent, hasAgentSeat, listAgents, type ConnectedAgent } from '../data/agents'
import { supabase } from '../data/supabase'
import { TeamShell } from '../team/TeamShell'
import { AGENT_CAN, AGENT_CANNOT, CONNECT_GUIDES, MCP_ADDRESS, NO_SEAT } from './agentsView'

/** /team/agents: how to connect an agent, and the switch that turns one off. */
export function AgentsPage() {
  const snap = useSyncExternalStore(subscribeAuth, getAuthSnap, getAuthSnap)
  const demo = supabase == null
  const userId = snap.session?.user.id ?? null
  const { teamId } = snap
  const [seat, setSeat] = useState<boolean | null>(null)
  const [agents, setAgents] = useState<ConnectedAgent[] | null>(demo ? [] : null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    startAuth()
  }, [])

  useEffect(() => {
    if (demo || teamId == null || userId == null) return
    let live = true
    Promise.all([hasAgentSeat(teamId, userId), listAgents()]).then(
      ([has, list]) => {
        if (!live) return
        setSeat(has)
        setAgents(list)
      },
      () => {
        if (live) setError('Couldn’t load your agents. Reload to try again.')
      },
    )
    return () => {
      live = false
    }
  }, [demo, teamId, userId])

  async function disconnect(agent: ConnectedAgent) {
    setError(null)
    try {
      await disconnectAgent(agent.clientId)
      setAgents((list) => (list ?? []).filter((item) => item.clientId !== agent.clientId))
    } catch {
      setError(`Couldn’t disconnect ${agent.name}. Try again.`)
    }
  }

  return (
    <TeamShell title="Agents" snap={snap} demo={demo}>
      <AgentsBody
        seat={seat}
        agents={agents}
        error={error}
        onDisconnect={(agent) => void disconnect(agent)}
      />
    </TeamShell>
  )
}

export function AgentsBody({
  seat,
  agents,
  error,
  onDisconnect,
}: {
  seat: boolean | null
  agents: ConnectedAgent[] | null
  error: string | null
  onDisconnect: (agent: ConnectedAgent) => void
}) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      {error != null ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {seat === false ? (
        <p role="status" className="rounded-lg border bg-card p-3 text-sm">
          {NO_SEAT}
        </p>
      ) : null}

      <section aria-labelledby="connect" className="grid gap-4 rounded-xl border bg-card p-5">
        <div>
          <h2 id="connect" className="text-lg font-semibold">
            Connect your agent
          </h2>
          <p className="text-sm text-muted-foreground">
            Tell Claude, or another agent you use, to write plays in your playbook.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Input readOnly aria-label="Connector address" value={MCP_ADDRESS} className="h-9" />
          <Button
            size="lg"
            variant="outline"
            aria-label="Copy connector address"
            onClick={() =>
              void navigator.clipboard.writeText(MCP_ADDRESS).then(
                () => setCopied(true),
                () => setCopied(false),
              )
            }
          >
            <Copy /> {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        {CONNECT_GUIDES.map((guide) => (
          <div key={guide.app}>
            <h3 className="font-medium">{guide.app}</h3>
            <ol className="list-decimal pl-5 text-sm">
              {guide.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
        ))}
      </section>

      <section aria-labelledby="connected" className="grid gap-3 rounded-xl border bg-card p-5">
        <h2 id="connected" className="text-lg font-semibold">
          Your connected agents
        </h2>
        {agents == null ? <p className="text-muted-foreground">Loading…</p> : null}
        {agents?.length === 0 ? <p className="text-sm text-muted-foreground">None yet.</p> : null}
        {agents != null && agents.length > 0 ? (
          <ul className="grid gap-2">
            {agents.map((agent) => (
              <li key={agent.clientId} className="flex items-center justify-between gap-3">
                <span>
                  {agent.name}{' '}
                  <span className="text-sm text-muted-foreground">
                    since {new Date(agent.since).toLocaleDateString()}
                  </span>
                </span>
                <Button
                  variant="destructive"
                  size="lg"
                  aria-label={`Disconnect ${agent.name}`}
                  onClick={() => onDisconnect(agent)}
                >
                  Disconnect
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="text-sm text-muted-foreground">
          Disconnecting works right away. Plays it saved stay in your playbook.
        </p>
      </section>

      <section aria-labelledby="limits" className="grid gap-3 rounded-xl border bg-card p-5">
        <h2 id="limits" className="text-lg font-semibold">
          What an agent can do
        </h2>
        <div className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <h3 className="font-medium">It can</h3>
            <ul className="list-disc pl-5">
              {AGENT_CAN.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="font-medium">It can’t</h3>
            <ul className="list-disc pl-5">
              {AGENT_CANNOT.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </div>
  )
}
