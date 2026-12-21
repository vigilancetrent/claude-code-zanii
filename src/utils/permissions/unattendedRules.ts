import type { ToolPermissionContext } from '../../Tool.js'

const MAX_RULES = 40
const SHELL_RULE = /^(?:Bash|PowerShell)\b/

export function getUnattendedRulesSection(
  context: Pick<ToolPermissionContext, 'mode' | 'alwaysAllowRules'>,
): string | undefined {
  if (context.mode === 'bypassPermissions' || context.mode === 'auto')
    return undefined
  const rules = [
    ...new Set(
      Object.values(context.alwaysAllowRules)
        .flatMap(list => list ?? [])
        .filter(rule => SHELL_RULE.test(rule)),
    ),
  ]
  if (rules.includes('Bash')) return undefined
  const allowed = rules.length
    ? ` These rules are also allowed: ${rules.slice(0, MAX_RULES).join(', ')}.`
    : ''
  return `# Commands in this session
Nobody is watching this session, so a command that needs approval is refused or waits for an answer. Read-only commands such as ls, cat, grep, head, tail, wc, diff and git status run without approval.${allowed}
- Use only allowed commands. If a needed one is refused, do not send variations of it. Use another tool or say in your final answer what could not be run.
- Create and change files with Write and Edit, inside the working folder. Do not use heredocs, printf or redirection for that, and do not use /tmp.
- Run commands one by one or joined with && or ;. Avoid subshells in parentheses and $( ).`
}
