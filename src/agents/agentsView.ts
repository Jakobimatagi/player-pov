import { BRAND } from '@/lib/brand'

/** The address a coach pastes into their agent. It has to match the function's MCP_URL. */
export const MCP_ADDRESS = `${BRAND.url}/mcp`

/** What the consent page and the Agents tab promise. The database enforces the same list. */
export const AGENT_CAN = [
  'Read your playbook, formations and depth chart, by jersey number',
  'Save new plays as drafts, and change drafts',
  'Fill in what each position does on a draft',
] as const

export const AGENT_CANNOT = [
  'See player names, notes or accounts',
  'Publish a play to players, or change a published one',
  'Delete anything, or invite or remove people',
] as const

export interface ConnectGuide {
  app: string
  steps: readonly string[]
}

export const CONNECT_GUIDES: readonly ConnectGuide[] = [
  {
    app: 'Claude',
    steps: [
      'In Claude, open Customize, then Connectors.',
      'Choose Add custom connector and paste the address above.',
      'Press Connect, log in to Scheme HQ and press Allow.',
    ],
  },
  {
    app: 'Claude on a Team or Enterprise plan',
    steps: [
      'An owner adds the address under Organization settings, then Connectors.',
      'Each coach opens Customize, then Connectors, and presses Connect.',
    ],
  },
  {
    app: 'Another app',
    steps: [
      'Look for “MCP” or “custom connector” in its settings and paste the address above.',
      'Log in to Scheme HQ when it asks, and press Allow.',
    ],
  },
]

/** Where an agent's access goes, in words a coach can check. */
export function returnPlace(redirectUri: string): { host: string; local: boolean } {
  try {
    const url = new URL(redirectUri)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (local) return { host: 'an app on this computer', local: true }
    if (url.protocol === 'https:') return { host: url.hostname, local: false }
    return { host: `the app that opens ${url.protocol}// links`, local: true }
  } catch {
    return { host: 'an unknown address', local: false }
  }
}

/** Browsers run these as code in our page, so an answer never goes to one. */
export function safeRedirect(url: string): string | null {
  try {
    return /^(javascript|data|vbscript|blob|file):$/i.test(new URL(url).protocol) ? null : url
  } catch {
    return null
  }
}

export const NO_SEAT = `Agent access isn’t turned on for you on this team yet. An agent can connect, but it can’t read or save anything in ${BRAND.name} until it is.`
