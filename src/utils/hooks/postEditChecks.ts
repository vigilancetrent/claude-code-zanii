import type { HooksSettings } from '../settings/types.js'

export const POST_EDIT_CHECK_MATCHER = 'Edit|Write|NotebookEdit|MultiEdit'
export const MAX_CHECK_OUTPUT_CHARS = 4000

type CheckResult = { status: number; stdout: string; stderr: string }
type PostEditCheckSettings = {
  postEditChecks?: { lint?: string; test?: string }
}

const postEditCheckHooks = new WeakSet<object>()

export function isPostEditCheckHook(hook: object): boolean {
  return postEditCheckHooks.has(hook)
}

export function withPostEditChecks(
  hooks: HooksSettings,
  settings: PostEditCheckSettings,
): HooksSettings {
  const commands = [
    settings.postEditChecks?.lint,
    settings.postEditChecks?.test,
  ]
    .filter(
      (command): command is string =>
        typeof command === 'string' && command.trim().length > 0,
    )
    .map(command => command.trim())
  if (commands.length === 0) return hooks
  const checkHooks = commands.map(command => ({
    type: 'command' as const,
    command,
  }))
  for (const hook of checkHooks) postEditCheckHooks.add(hook)
  return {
    ...hooks,
    PostToolUse: [
      ...(hooks.PostToolUse ?? []),
      { matcher: POST_EDIT_CHECK_MATCHER, hooks: checkHooks },
    ],
  }
}

export function keepTail(text: string, limit: number): string {
  if (text.length <= limit) return text
  const dropped = text.length - limit
  return `[${dropped} earlier characters left out]\n${text.slice(-limit)}`
}

export function postEditCheckFeedback(
  hook: { command: string },
  result: CheckResult,
): string | null {
  if (result.status === 0 || !isPostEditCheckHook(hook)) return null
  const output = [result.stdout, result.stderr]
    .map(part => part.trim())
    .filter(Boolean)
    .join('\n')
  return `Post-edit check failed with exit code ${result.status}: ${hook.command}\n${keepTail(output, MAX_CHECK_OUTPUT_CHARS) || 'The command printed nothing.'}\nFix the cause before you continue, or say why it cannot pass.`
}
