export type HarnessSettingType =
  | 'number'
  | 'boolean'
  | 'string'
  | 'choice'
  | 'stringList'
  | 'numberMap'

export type HarnessSettingDescriptor = {
  name: string
  path: string[]
  type: HarnessSettingType
  choices?: readonly string[]
  defaultLabel: string
  description: string
}

function setting(
  name: string,
  type: HarnessSettingType,
  defaultLabel: string,
  description: string,
  choices?: readonly string[],
): HarnessSettingDescriptor {
  return {
    name,
    path: name.split('.'),
    type,
    choices,
    defaultLabel,
    description,
  }
}

export const HARNESS_SETTINGS: readonly HarnessSettingDescriptor[] = [
  setting(
    'autoScrollEnabled',
    'boolean',
    'true',
    'Full-screen view follows new output again after you send a message or scroll to the bottom.',
  ),
  setting(
    'scrollSpeed',
    'number',
    '1',
    'Rows moved per mouse wheel event in the full-screen view, above 0 and up to 20.',
  ),
  setting(
    'wheelScrollAccelerationEnabled',
    'boolean',
    'true',
    'A fast wheel spin scrolls further per event than a slow one.',
  ),
  setting(
    'maxProseWidth',
    'number',
    'full width',
    'Column count at which response text wraps in a wide terminal.',
  ),
  setting(
    'bashOutputMaxChars',
    'number',
    '30000',
    'Characters of shell output kept before it is cut.',
  ),
  setting(
    'taskOutputMaxChars',
    'number',
    '32000',
    'Characters of background task output kept before it is cut.',
  ),
  setting(
    'toolResultMaxChars',
    'numberMap',
    'none',
    'Result size limit for one tool. Set as toolResultMaxChars.<tool name>.',
  ),
  setting(
    'maxEffortLevel',
    'choice',
    'no cap',
    'Highest effort level sent to any provider.',
    ['low', 'medium', 'high', 'xhigh', 'max'],
  ),
  setting(
    'autoCompactWindow',
    'number',
    'model window',
    'Context size in tokens that auto-compact assumes.',
  ),
  setting(
    'subagentDelegation',
    'choice',
    'proactive',
    'How freely the main agent starts helper agents.',
    ['disabled', 'explicit', 'proactive'],
  ),
  setting(
    'maxSubagentDepth',
    'number',
    '3',
    'Layers of helper agents allowed below the conversation.',
  ),
  setting(
    'maxConcurrentSubagents',
    'number',
    '20',
    'Helper agents that may run at the same time.',
  ),
  setting(
    'planModel',
    'string',
    'session model',
    'Model used while in plan mode.',
  ),
  setting(
    'sideTaskModel',
    'string',
    'session model',
    'Model for titles, summaries and other small side tasks.',
  ),
  setting(
    'repoMap',
    'boolean',
    'false',
    'Put a ranked map of the code in the system prompt.',
  ),
  setting(
    'postEditChecks.lint',
    'string',
    'none',
    'Shell command run after every file edit. A failure goes back to the model.',
  ),
  setting(
    'postEditChecks.test',
    'string',
    'none',
    'Test command run after every file edit. A failure goes back to the model.',
  ),
  setting(
    'turnRecord',
    'boolean',
    'true',
    'Show files changed, commands run and the last check after each turn.',
  ),
  setting(
    'completionChecks.evidence',
    'boolean',
    'false',
    'Remind the model when a check failed or files changed after the last check.',
  ),
  setting(
    'completionChecks.intentNudge',
    'boolean',
    'false',
    'Remind the model when it announces an action and makes no tool call.',
  ),
  setting(
    'completionChecks.finalCheck',
    'boolean',
    'false',
    'Compare the result with the request once before finishing.',
  ),
  setting(
    'trimToolResultsOnOverflow',
    'boolean',
    'false',
    'Shorten old large tool results before compacting when context is full.',
  ),
  setting(
    'autoModeBatchReview',
    'boolean',
    'false',
    'In auto mode, review the tool calls of one response in one request.',
  ),
  setting(
    'harnessMarker',
    'boolean',
    'false',
    'Mark real harness reminders so copies inside tool results count as data.',
  ),
  setting(
    'mcpToolTimeoutMs',
    'number',
    '1800000',
    'Time limit in milliseconds for one MCP tool call.',
  ),
  setting(
    'toolCallTimeoutMs',
    'number',
    'no limit',
    'Time limit in milliseconds for any tool call that has none of its own.',
  ),
  setting(
    'memoryExtractionEveryTurns',
    'number',
    '1',
    'Run the background memory extractor every N turns.',
  ),
  setting(
    'resumeInterruptedSessions',
    'choice',
    'notify',
    'At start, list a session that stopped in the middle of a turn.',
    ['notify', 'off'],
  ),
  setting(
    'goalContinuation',
    'boolean',
    'true',
    'Start another turn by itself while a /goal is active.',
  ),
  setting(
    'subprocessEnvKeep',
    'stringList',
    'none',
    'Names of credential variables that shell commands may still inherit.',
  ),
  setting(
    'sessionLimits.maxCostUsd',
    'number',
    'unset',
    'Stop the session when its cost reaches this many US dollars. Needs a price for the model.',
  ),
  setting(
    'sessionLimits.maxTokens',
    'number',
    'unset',
    'Stop the session when input plus output tokens reach this number, helpers included.',
  ),
  setting(
    'sessionLimits.maxTurns',
    'number',
    'unset',
    'Most model requests allowed in one user turn.',
  ),
  setting(
    'sessionLimits.maxToolCalls',
    'number',
    'unset',
    'Most tool calls allowed in one user turn.',
  ),
  setting(
    'workflowTokenBudget',
    'number',
    '5000000',
    'Output token ceiling for a workflow run that sets none itself.',
  ),
  setting(
    'goalContinuationMaxRounds',
    'number',
    '10',
    'Most automatic rounds the session goal may add. At most 150.',
  ),
]

export const REFUSED_SETTING_GUIDANCE: Readonly<Record<string, string>> = {
  permissions: 'Use /permissions to change permission rules.',
  hooks: 'Use /hooks to change hooks.',
  env: 'Use /update-config, or edit the settings file, to change environment variables.',
}
