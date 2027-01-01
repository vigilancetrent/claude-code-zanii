import isEqual from 'lodash-es/isEqual.js'
import isUndefined from 'lodash-es/isUndefined.js'
import omitBy from 'lodash-es/omitBy.js'
import type {
  McpServerConfig,
  ScopedMcpServerConfig,
} from '../services/mcp/types.js'
import { ConductorJobError, type ConductorJob } from './jobFile.js'
import { mcpServerArguments } from './managedMode.js'
import { isManagedRun } from './managedState.js'

const FIRST_ARGUMENT_INDEX = 2

let jobServers: Record<string, McpServerConfig> = {}

async function readJobServers(
  job: ConductorJob,
): Promise<Record<string, McpServerConfig>> {
  const { parseMcpConfig } = await import('../services/mcp/config.js')
  const { config, errors } = parseMcpConfig({
    configObject: { mcpServers: job.mcp_servers },
    expandVars: true,
    scope: 'dynamic',
  })
  const problem = errors[0]
  if (!config || problem) {
    throw new ConductorJobError(
      `field "mcp_servers": ${problem?.path} ${problem?.message}`,
    )
  }
  return config.mcpServers
}

export async function prepareJobMcpServers(job: ConductorJob): Promise<void> {
  const serverArguments = mcpServerArguments(job)
  if (serverArguments.length === 0) return
  jobServers = await readJobServers(job)
  if (isManagedRun()) return
  process.argv.splice(FIRST_ARGUMENT_INDEX, 0, ...serverArguments)
}

export function mayStartMcpServer(
  name: string,
  config: ScopedMcpServerConfig,
): boolean {
  if (!isManagedRun()) return true
  const { scope: _scope, ...settings } = config
  const jobServer = Object.hasOwn(jobServers, name) ? jobServers[name] : null
  return (
    jobServer !== null &&
    isEqual(omitBy(settings, isUndefined), omitBy(jobServer, isUndefined))
  )
}
