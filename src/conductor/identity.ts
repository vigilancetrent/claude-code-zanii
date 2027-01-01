import type { ConductorJob } from './jobFile.js'

export const LESSONS_HEADING = '# Lessons from earlier jobs'
export const GRANT_RULES_HEADING = '# Grants in this job'

export function replaceIdentityLine(
  job: ConductorJob | null,
  prompt: string,
): string {
  const systemPrompt = job?.agent?.system_prompt
  if (!systemPrompt) return prompt
  const leadingWhitespace = prompt.match(/^\s*/)?.[0] ?? ''
  const body = prompt.slice(leadingWhitespace.length)
  const lineEnd = body.indexOf('\n')
  const rest = lineEnd === -1 ? '' : body.slice(lineEnd)
  return `${leadingWhitespace}${systemPrompt}${rest}`
}

export function buildLessonsSection(job: ConductorJob | null): string | null {
  const lessons = job?.agent?.lessons
  if (!lessons || lessons.length === 0) return null
  return [LESSONS_HEADING, ...lessons.map(lesson => `- ${lesson}`)].join('\n')
}

export function buildGrantRulesSection(
  job: ConductorJob | null,
): string | null {
  const gated = job?.grant?.gated ?? []
  const isEnforced = (job?.grant?.mode ?? 'enforce') === 'enforce'
  if (gated.length === 0 || !isEnforced) return null
  return [
    GRANT_RULES_HEADING,
    `These kinds of action need a grant in this job: ${gated.join(', ')}. ccz checks every tool call and refuses one without a grant.`,
    'When a call is refused, do not try to reach the same result in another way. Go on with the rest of the work. If the job cannot be finished without it, say so on a line that starts with NEEDS YOU.',
  ].join('\n')
}

export function buildAgentHeaders(
  job: ConductorJob | null,
): Record<string, string> {
  if (!job) return {}
  const headers: Record<string, string> = { 'x-conductor-job-id': job.job_id }
  if (job.agent?.id) headers['x-conductor-agent-id'] = job.agent.id
  if (job.agent?.version) {
    headers['x-conductor-agent-version'] = job.agent.version
  }
  return headers
}

export function filterToolsForAgent<T extends { name: string }>(
  job: ConductorJob | null,
  tools: readonly T[],
): T[] {
  const allowed = job?.agent?.tools
  if (!allowed) return [...tools]
  const allowedNames = new Set(allowed)
  return tools.filter(tool => allowedNames.has(tool.name))
}
