import type { SystemPrompt } from '../../../utils/systemPromptType.js'
import { asSystemPrompt } from '../../../utils/systemPromptType.js'
import { logForDebugging } from '../../../utils/debug.js'
import { createUserMessage } from '../../../utils/messages.js'
import { getAPIProvider } from '../../../utils/model/providers.js'
import { activeServerProfile } from '../../../utils/model/serverProfile.js'
import type { Tools } from '../../../Tool.js'
import type { Options } from '../claude.js'

const PRIVATE_HOST =
  /^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[::1\]|[\w-]+$|.+\.local$)/i
const WARM_UP_TIMEOUT_MS = 5 * 60_000

export function isOwnServer(url: string | undefined): boolean {
  try {
    return PRIVATE_HOST.test(new URL(url ?? '').hostname)
  } catch {
    return false
  }
}

export function shouldWarmUp(): boolean {
  if (getAPIProvider() !== 'openai' || process.env.OPENAI_AUTH_MODE)
    return false
  return (
    activeServerProfile()?.warmUp ?? isOwnServer(process.env.OPENAI_BASE_URL)
  )
}

export async function warmUpServer(
  systemPrompt: SystemPrompt | string[],
  tools: Tools,
  options: Omit<Options, 'maxOutputTokensOverride'>,
): Promise<boolean> {
  if (!shouldWarmUp()) return false
  const startedAt = Date.now()
  const { queryModelOpenAI } = await import('./index.js')
  for await (const _output of queryModelOpenAI(
    [createUserMessage({ content: 'Reply with OK.' })],
    asSystemPrompt([...systemPrompt]),
    tools,
    AbortSignal.timeout(WARM_UP_TIMEOUT_MS),
    { ...options, maxOutputTokensOverride: 1 },
    2,
    true,
  )) {
  }
  logForDebugging(`[OpenAI] server warmed up in ${Date.now() - startedAt}ms`)
  return true
}
