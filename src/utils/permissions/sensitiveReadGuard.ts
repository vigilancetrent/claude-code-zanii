import { tmpdir } from 'os'
import type { Tool, ToolPermissionContext } from '../../Tool.js'
import { getPathsForPermissionCheck } from '../fsOperations.js'
import { logError } from '../log.js'
import {
  hasSuspiciousWindowsPathPattern,
  matchingRuleForInput,
} from './filesystem.js'
import type {
  PermissionDecision,
  PermissionDecisionReason,
} from './PermissionResult.js'
import { isSensitivePath } from './sensitivePaths.js'

export type SensitiveReadOutcome = 'unchanged' | 'prompt' | 'deny'

export type SensitiveReadFacts = {
  isAutoMode: boolean
  isReadOnlyPathTool: boolean
  currentBehavior: PermissionDecision['behavior']
  decidedByRule: boolean
  hasReadAllowRuleForPath: boolean
  pathNeedsUserApproval: boolean
  canPromptUser: boolean
}

export function decideSensitiveRead(
  facts: SensitiveReadFacts,
): SensitiveReadOutcome {
  if (!facts.isAutoMode) return 'unchanged'
  if (!facts.isReadOnlyPathTool) return 'unchanged'
  if (facts.currentBehavior === 'deny') return 'unchanged'
  if (facts.decidedByRule) return 'unchanged'
  if (!facts.pathNeedsUserApproval) return 'unchanged'
  if (facts.hasReadAllowRuleForPath) return 'unchanged'
  return facts.canPromptUser ? 'prompt' : 'deny'
}

export function isExplicitAskRule(
  decisionReason: PermissionDecisionReason | undefined,
): boolean {
  return (
    decisionReason?.type === 'rule' &&
    decisionReason.rule.ruleBehavior === 'ask'
  )
}

function isInsideTemporaryFolder(path: string): boolean {
  const normalize = (value: string) => value.replaceAll('\\', '/').toLowerCase()
  const temporaryRoot = normalize(tmpdir())
  const candidate = normalize(path)
  return (
    candidate === temporaryRoot || candidate.startsWith(`${temporaryRoot}/`)
  )
}

export function pathNeedsUserApprovalToRead(path: string): boolean {
  if (isSensitivePath(path)) return true
  return hasSuspiciousWindowsPathPattern(path) && !isInsideTemporaryFolder(path)
}

type ReadPathFacts = Pick<
  SensitiveReadFacts,
  'isReadOnlyPathTool' | 'pathNeedsUserApproval' | 'hasReadAllowRuleForPath'
> & { path: string }

const NOT_A_READ_OF_A_PATH: ReadPathFacts = {
  path: '',
  isReadOnlyPathTool: false,
  pathNeedsUserApproval: false,
  hasReadAllowRuleForPath: false,
}

function readPathFacts(
  tool: Tool,
  input: { [key: string]: unknown },
  toolPermissionContext: ToolPermissionContext,
): ReadPathFacts {
  if (typeof tool.getPath !== 'function') return NOT_A_READ_OF_A_PATH
  const parsed = tool.inputSchema.safeParse(input)
  if (!parsed.success) return NOT_A_READ_OF_A_PATH
  if (!tool.isReadOnly(parsed.data)) return NOT_A_READ_OF_A_PATH
  try {
    const path = tool.getPath(parsed.data)
    const pathsNeedingApproval = getPathsForPermissionCheck(path).filter(
      pathNeedsUserApprovalToRead,
    )
    return {
      path,
      isReadOnlyPathTool: true,
      pathNeedsUserApproval: pathsNeedingApproval.length > 0,
      hasReadAllowRuleForPath: pathsNeedingApproval.every(
        pathToCheck =>
          matchingRuleForInput(
            pathToCheck,
            toolPermissionContext,
            'read',
            'allow',
          ) !== null,
      ),
    }
  } catch (error) {
    logError(error)
    return {
      path: tool.name,
      isReadOnlyPathTool: true,
      pathNeedsUserApproval: true,
      hasReadAllowRuleForPath: false,
    }
  }
}

export function guardSensitiveRead(
  tool: Tool,
  input: { [key: string]: unknown },
  toolPermissionContext: ToolPermissionContext,
  currentDecision: PermissionDecision,
  isAutoMode: boolean,
): PermissionDecision | null {
  if (!isAutoMode) return null
  const { path, ...pathFacts } = readPathFacts(
    tool,
    input,
    toolPermissionContext,
  )
  const outcome = decideSensitiveRead({
    ...pathFacts,
    isAutoMode,
    currentBehavior: currentDecision.behavior,
    decidedByRule: currentDecision.decisionReason?.type === 'rule',
    canPromptUser: !toolPermissionContext.shouldAvoidPermissionPrompts,
  })
  if (outcome === 'unchanged') return null
  const message = `Claude requested permissions to read from ${path}, which may hold credentials or keys and needs your approval.`
  if (outcome === 'deny') {
    return {
      behavior: 'deny',
      message,
      decisionReason: {
        type: 'asyncAgent',
        reason:
          'Reading a file that may hold credentials requires interactive approval and permission prompts are not available in this context',
      },
    }
  }
  return {
    behavior: 'ask',
    message,
    decisionReason: {
      type: 'safetyCheck',
      reason: 'Path matches the built-in list of credential and key files',
      classifierApprovable: false,
    },
  }
}
