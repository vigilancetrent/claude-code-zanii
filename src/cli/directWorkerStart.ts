import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getClaudeConfigHomeDir } from '../utils/envUtils.js'

const NEEDS_NETWORK_SETUP =
  /^(https?_proxy|all_proxy|node_extra_ca_certs|claude_code_client_(cert|key).*)$/i

export type WorkerStart = { config: string; once: boolean }

export function parseWorkerStart(args: string[]): WorkerStart | undefined {
  const [command, ...rest] = args
  const once = rest.includes('--once')
  const others = rest.filter(arg => arg !== '--once')
  const config = others[0]
  if (command !== 'work' || others.length !== 1 || !config) return undefined
  return config.startsWith('-') ? undefined : { config, once }
}

export function needsNetworkSetup(
  env: Record<string, string | undefined>,
): boolean {
  return Object.entries(env).some(
    ([name, value]) => value && NEEDS_NETWORK_SETUP.test(name),
  )
}

export function readSettingsEnv(
  path = join(getClaudeConfigHomeDir(), 'settings.json'),
): Record<string, string> {
  try {
    const { env } = JSON.parse(readFileSync(path, 'utf8')) as {
      env?: Record<string, unknown>
    }
    return Object.fromEntries(
      Object.entries(env ?? {}).map(([name, value]) => [name, String(value)]),
    )
  } catch {
    return {}
  }
}
