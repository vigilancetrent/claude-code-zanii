import type { LocalCommandCall } from '../../types/command.js'
import { getOriginalCwd } from '../../bootstrap/state.js'
import { collectMetrics, formatMetrics } from '../../utils/harnessMetrics.js'

const DEFAULT_DAYS = 7
const ALL_PROJECTS = 'all'

export function parseMetricsArgs(
  args: string,
): { days: number; all: boolean } | null {
  const words = args.trim().split(/\s+/).filter(Boolean)
  const all = words.includes(ALL_PROJECTS)
  const rest = words.filter(word => word !== ALL_PROJECTS)
  if (rest.length > 1) return null
  const days = rest.length ? Number(rest[0]) : DEFAULT_DAYS
  return Number.isFinite(days) && days > 0 ? { days, all } : null
}

export const call: LocalCommandCall = async args => {
  const options = parseMetricsArgs(args)
  if (!options)
    return {
      type: 'text',
      value: 'Use: /metrics [days] [all]. Days must be a number above 0.',
    }
  const metrics = await collectMetrics({
    days: options.days,
    project: options.all ? undefined : getOriginalCwd(),
  })
  return { type: 'text', value: formatMetrics(metrics, options.days) }
}
