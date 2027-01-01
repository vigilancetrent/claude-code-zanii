import {
  PROBE_TIME_LIMIT_MS,
  type ProbeResults,
  runModelProbes,
  type SendProbe,
  toObserved,
} from '../../services/api/openai/modelProbes.js'
import {
  COMPLETION_CHECK_NAMES,
  type CompletionCheckName,
  currentProfileTarget,
  type ModelProfile,
  modelProfilePath,
  modelProfilesDirectory,
  PROBE_NAMES,
  type ProbeName,
  type ProfileTarget,
  type PromptStyle,
  readModelProfile,
  updateModelProfile,
} from '../../utils/model/modelProfile.js'

const PROBE_LABELS: Record<ProbeName, string> = {
  nativeToolCall: 'Returns a native tool call',
  forcedToolChoice: 'Honours a forced tool choice',
  jsonSchemaOutput: 'Returns valid JSON for a JSON schema',
  reasoningEffort: 'Accepts reasoning_effort',
  reasoningContent: 'Returns reasoning content',
}
const NO_TARGET_MESSAGE =
  'Model profiles need an OpenAI-style server. Set OPENAI_MODEL (and OPENAI_BASE_URL) or pass --model.'
const HOW_TO_CREATE =
  'Create one with "ccz probe-model" or "ccz model-profile set prompt=lean".'
const MILLISECONDS_PER_SECOND = 1000

export type ShownModelProfile = { path: string; profile?: ModelProfile }
export type ChosenChange = {
  promptStyle?: PromptStyle | null
  completionChecks?: CompletionCheckName[] | null
}
type CommandOptions = { model?: string; json?: boolean }
type Declared = ModelProfile['declared']

function parsePromptStyle(value: string): PromptStyle | null {
  if (value === 'lean' || value === 'full') return value
  if (value === 'auto') return null
  throw new Error(`prompt must be lean, full or auto, not "${value}"`)
}

function parseChecks(value: string): CompletionCheckName[] | null {
  if (value === 'none') return null
  const names = value.split(',').filter(Boolean)
  const unknown = names.filter(
    name => !COMPLETION_CHECK_NAMES.includes(name as CompletionCheckName),
  )
  if (unknown.length > 0 || names.length === 0)
    throw new Error(
      `checks must be none or a comma list of ${COMPLETION_CHECK_NAMES.join(', ')}`,
    )
  return [...new Set(names)] as CompletionCheckName[]
}

export function parseChosenAssignments(assignments: string[]): ChosenChange {
  if (assignments.length === 0)
    throw new Error('Give at least one of prompt=lean|full|auto or checks=...')
  const change: ChosenChange = {}
  for (const assignment of assignments) {
    const separator = assignment.indexOf('=')
    const key = assignment.slice(0, separator)
    const value = assignment.slice(separator + 1)
    if (separator > 0 && key === 'prompt')
      change.promptStyle = parsePromptStyle(value)
    else if (separator > 0 && key === 'checks')
      change.completionChecks = parseChecks(value)
    else
      throw new Error(
        `Unknown setting "${assignment}". Use prompt= or checks=.`,
      )
  }
  return change
}

export function applyChosenChange(
  profile: ModelProfile,
  change: ChosenChange,
): ModelProfile {
  const chosen = { ...profile.chosen }
  if (change.promptStyle === null) delete chosen.promptStyle
  else if (change.promptStyle) chosen.promptStyle = change.promptStyle
  if (change.completionChecks === null) delete chosen.completionChecks
  else if (change.completionChecks)
    chosen.completionChecks = change.completionChecks
  return { ...profile, chosen }
}

function declaredLine(declared: Declared): string {
  const parts = [
    declared.contextWindow
      ? `context window ${declared.contextWindow} tokens`
      : null,
    declared.maxOutput ? `output limit ${declared.maxOutput} tokens` : null,
  ].filter(Boolean)
  return `  Declared by the server: ${parts.join(', ') || 'nothing recorded'}`
}

function observedLines(observed: ModelProfile['observed']): string[] {
  const probed = PROBE_NAMES.flatMap(name => {
    const observation = observed[name]
    return observation
      ? [
          `    ${PROBE_LABELS[name]}: ${observation.answer} (probed ${observation.probedAt})`,
        ]
      : []
  })
  const first = observed.firstRequestSeconds
  const timing = first
    ? [
        `    First short request: ${first.seconds === null ? 'unknown' : `${first.seconds.toFixed(1)} seconds`} (probed ${first.probedAt})`,
      ]
    : []
  const lines = [...probed, ...timing]
  return lines.length > 0
    ? ['  Observed by probes:', ...lines]
    : ['  Observed by probes: nothing yet, run "ccz probe-model"']
}

function measuredLines(measured: ModelProfile['measured']): string[] {
  if (measured.length === 0) return ['  Measured by benchmarks: nothing yet']
  return [
    '  Measured by benchmarks:',
    ...measured.map(
      result =>
        `    ${result.taskSet}: ${result.passes} of ${result.runs} passed (${Math.round(result.passRate * 100)}%), build ${result.build || 'unknown'}, ${result.measuredAt}`,
    ),
  ]
}

function chosenLine(chosen: ModelProfile['chosen']): string {
  const style = chosen.promptStyle ?? 'not set (the model name decides)'
  const checks = chosen.completionChecks?.join(', ') || 'none'
  return `  Chosen: prompt style ${style}, completion checks ${checks}`
}

export function formatModelProfile(shown: ShownModelProfile | null): string[] {
  if (!shown) return ['Model profile: only kept for OpenAI-style servers']
  const { profile, path } = shown
  if (!profile) return [`Model profile: none for this model. ${HOW_TO_CREATE}`]
  return [
    `Model profile: ${profile.model} (${path})`,
    declaredLine(profile.declared),
    ...observedLines(profile.observed),
    ...measuredLines(profile.measured),
    chosenLine(profile.chosen),
  ]
}

export function formatProbeResults(results: ProbeResults): string[] {
  const seconds = results.firstRequestSeconds
  return [
    ...PROBE_NAMES.map(name => {
      const { answer, detail } = results.findings[name]
      return `${PROBE_LABELS[name]}: ${answer}${detail ? ` (${detail})` : ''}`
    }),
    `First short request: ${seconds === null ? 'unknown' : `${seconds.toFixed(1)} seconds`}`,
  ]
}

export function createProbeSender(
  server: string,
  apiKey: string | undefined,
): SendProbe {
  const address = `${server.replace(/\/+$/, '')}/chat/completions`
  return async (body, signal) => {
    const response = await fetch(address, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(body),
      signal,
    })
    return {
      status: response.status,
      body: await response.json().catch(() => null),
    }
  }
}

export async function probeAndRecord(probe: {
  target: ProfileTarget
  send: SendProbe
  directory: string
  declared?: Declared
  timeLimitMs?: number
  now?: () => number
}): Promise<{ results: ProbeResults; path: string; profile: ModelProfile }> {
  const results = await runModelProbes({
    model: probe.target.model,
    send: probe.send,
    timeLimitMs: probe.timeLimitMs,
    now: probe.now,
  })
  const saved = updateModelProfile(probe.directory, probe.target, profile => ({
    ...profile,
    declared: probe.declared ?? profile.declared,
    observed: toObserved(results),
  }))
  return { results, ...saved }
}

function requireTarget(flagModel: string | undefined): ProfileTarget {
  const target = currentProfileTarget(process.env, flagModel)
  if (target) return target
  console.error(NO_TARGET_MESSAGE)
  process.exit(1)
}

async function declaredFromModelList(model: string): Promise<Declared> {
  const { getModelCapability } = await import(
    '../../utils/model/modelCapabilities.js'
  )
  const capability = getModelCapability(model)
  if (!capability?.max_input_tokens && !capability?.max_tokens) return {}
  return {
    contextWindow: capability.max_input_tokens,
    maxOutput: capability.max_tokens,
    readAt: new Date().toISOString(),
  }
}

export async function probeModelHandler(
  options: CommandOptions & { timeout?: string },
): Promise<void> {
  const target = requireTarget(options.model)
  const seconds = Number(options.timeout)
  const { activeServerProfile } = await import(
    '../../utils/model/serverProfile.js'
  )
  const { results, path, profile } = await probeAndRecord({
    target,
    send: createProbeSender(
      target.server,
      process.env.OPENAI_API_KEY || activeServerProfile()?.apiKey,
    ),
    directory: modelProfilesDirectory(),
    declared: await declaredFromModelList(target.model),
    timeLimitMs:
      Number.isFinite(seconds) && seconds > 0
        ? seconds * MILLISECONDS_PER_SECOND
        : PROBE_TIME_LIMIT_MS,
  })
  console.log(
    options.json
      ? JSON.stringify({ path, results, profile }, null, 2)
      : [
          `Probed ${profile.model} on ${profile.server}`,
          ...formatProbeResults(results),
          `Saved to ${path}`,
        ].join('\n'),
  )
}

export function modelProfileShowHandler(options: CommandOptions): void {
  const target = requireTarget(options.model)
  const directory = modelProfilesDirectory()
  const shown: ShownModelProfile = {
    path: modelProfilePath(directory, target),
    profile: readModelProfile(directory, target),
  }
  console.log(
    options.json
      ? JSON.stringify(shown, null, 2)
      : formatModelProfile(shown).join('\n'),
  )
}

export function modelProfileSetHandler(
  assignments: string[],
  options: CommandOptions,
): void {
  const target = requireTarget(options.model)
  let change: ChosenChange
  try {
    change = parseChosenAssignments(assignments)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
  const shown = updateModelProfile(modelProfilesDirectory(), target, profile =>
    applyChosenChange(profile, change),
  )
  console.log(
    options.json
      ? JSON.stringify(shown, null, 2)
      : formatModelProfile(shown).join('\n'),
  )
}
