import {
  ListResourcesResultSchema,
  ReadResourceResultSchema,
} from '@modelcontextprotocol/sdk/types.js'
import type { ConnectedMCPServer } from '../../services/mcp/types.js'
import {
  isBuiltinZaniiConnectEnabled,
  isZaniiConnectKeySet,
  ZANII_CONNECT_KEY_ENV,
  ZANII_CONNECT_SERVER_NAME,
} from '../../services/mcp/zaniiConnect.js'
import type { LocalCommandCall } from '../../types/command.js'
import { errorMessage } from '../../utils/errors.js'
import { getInitialSettings } from '../../utils/settings/settings.js'

const MAX_ACCOUNTS_SHOWN = 50

const SETUP_HINT = `Set ${ZANII_CONNECT_KEY_ENV} to a Zanii Connect API key, then restart ccz. Create the key with POST /auth/keys and scope it narrowly, for example {"name":"ccz","scopes":["gmail.*","calendar.*"]}.`

type LinkedAccount = {
  provider: string
  accountEmail: string
  status: string
}

function readStringField(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  return typeof value === 'string' && value ? value : 'unknown'
}

async function readLinkedAccounts(
  client: ConnectedMCPServer,
): Promise<LinkedAccount[]> {
  const listed = await client.client.request(
    { method: 'resources/list' },
    ListResourcesResultSchema,
  )
  const resources = listed.resources
    .filter(resource => resource.uri.startsWith('zanii://connection/'))
    .slice(0, MAX_ACCOUNTS_SHOWN)
  return Promise.all(
    resources.map(async resource => {
      const read = await client.client.request(
        { method: 'resources/read', params: { uri: resource.uri } },
        ReadResourceResultSchema,
      )
      const first = read.contents[0]
      const text = first && 'text' in first ? first.text : ''
      let record: Record<string, unknown> = {}
      try {
        record = JSON.parse(text) as Record<string, unknown>
      } catch {
        record = {}
      }
      return {
        provider: readStringField(record, 'provider'),
        accountEmail: readStringField(record, 'account_email'),
        status: readStringField(record, 'status'),
      }
    }),
  )
}

export const call: LocalCommandCall = async (_args, context) => {
  const settings = getInitialSettings().zaniiConnect
  const keySet = isZaniiConnectKeySet()
  const connection = context
    .getAppState()
    .mcp.clients.find(client => client.name === ZANII_CONNECT_SERVER_NAME)

  const lines = [
    `API key (${ZANII_CONNECT_KEY_ENV}): ${keySet ? 'set' : 'not set'}`,
    `Built-in server: ${isBuiltinZaniiConnectEnabled(settings) ? 'enabled' : settings?.enabled === false ? 'disabled in settings' : 'off'}`,
    `Server: ${connection ? connection.type : 'not configured'}`,
    `Tool filter: ${settings?.tools ? settings.tools.map(pattern => `\`${pattern}\``).join(', ') : 'none (all tools exposed)'}`,
  ]

  if (!connection) {
    lines.push('', SETUP_HINT)
    return { type: 'text', value: lines.join('\n') }
  }
  if (connection.type !== 'connected') {
    lines.push('', 'Run /mcp to see the connection error.')
    if (!keySet) lines.push(SETUP_HINT)
    return { type: 'text', value: lines.join('\n') }
  }

  try {
    const accounts = await readLinkedAccounts(connection)
    lines.push('', 'Linked accounts:')
    if (accounts.length === 0) {
      lines.push('  none. Link an app in Zanii Connect first.')
    }
    for (const account of accounts) {
      lines.push(
        `  ${account.provider}  ${account.accountEmail}  ${account.status}`,
      )
    }
  } catch (error) {
    lines.push('', `Could not read linked accounts: ${errorMessage(error)}`)
  }
  return { type: 'text', value: lines.join('\n') }
}
