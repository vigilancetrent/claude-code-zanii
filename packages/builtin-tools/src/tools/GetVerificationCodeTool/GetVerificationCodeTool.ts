import { z } from 'zod/v4'
import type { MCPServerConnection } from 'src/services/mcp/types.js'
import { buildTool, type ToolDef, type ToolUseContext } from 'src/Tool.js'
import { lazySchema } from 'src/utils/lazySchema.js'
import {
  chromeClient,
  findRecentVerificationEmails,
  readTabUrl,
  typeIntoTab,
  VerificationCodeError,
  zaniiConnectClient,
} from './mcpSources.js'
import {
  extractVerificationCode,
  registrableDomain,
  VERIFICATION_EMAIL_MAX_AGE_MINUTES,
} from './verificationCode.js'

export const GET_VERIFICATION_CODE_TOOL_NAME = 'GetVerificationCode'
const ZANII_GMAIL_SEARCH_TOOL = 'mcp__zanii-connect__gmail_search'
const CHROME_TOOL_PREFIX = 'mcp__claude-in-chrome__'
const PENDING_APPROVAL_MAX_AGE_MS = 120_000
const GENERIC_FAILURE =
  'Could not get the verification code. Nothing was entered.'

const DESCRIPTION =
  'Reads a one-time verification code from the user’s recent email and types it into the focused field of a Chrome tab, after the user approves.'

const PROMPT = `Finish an email one-time-code login in Chrome without seeing the code.

Use this when a site open in a Chrome tab has emailed the user a verification code (OTP) and the page is waiting for it. First click the code input so it has focus, then call this tool with that tab's tabId. The tool reads the tab's address itself, looks only at emails from that site's domain received in the last ${VERIFICATION_EMAIL_MAX_AGE_MINUTES} minutes, asks the user to approve, and types the code into the focused field. You never see the code. If it fails, tell the user why; do not try to read the email yourself to get the code.`

const inputSchema = lazySchema(() =>
  z.strictObject({
    tabId: z
      .number()
      .int()
      .describe('Chrome tab id whose focused field should receive the code'),
  }),
)
type InputSchema = ReturnType<typeof inputSchema>
type Input = z.infer<InputSchema>

const outputSchema = lazySchema(() => z.object({ message: z.string() }))
type OutputSchema = ReturnType<typeof outputSchema>
export type Output = z.infer<OutputSchema>

type PendingApproval = {
  code: string
  senderDomain: string
  tabDomain: string
  createdAtMs: number
}

const pendingApprovals = new Map<number, PendingApproval>()

export function isVerificationCodeToolAvailable(
  mcpToolNames: readonly string[],
): boolean {
  return (
    mcpToolNames.includes(ZANII_GMAIL_SEARCH_TOOL) &&
    mcpToolNames.some(name => name.startsWith(CHROME_TOOL_PREFIX))
  )
}

export function approvalPrompt(senderDomain: string, tabDomain: string) {
  return `Enter the verification code from ${senderDomain} into ${tabDomain}?`
}

export function enteredMessage(senderDomain: string) {
  return `Entered the verification code from ${senderDomain}.`
}

function mcpClients(context: ToolUseContext): readonly MCPServerConnection[] {
  return context.getAppState().mcp.clients
}

async function resolvePendingApproval(
  clients: readonly MCPServerConnection[],
  tabId: number,
  nowMs: number,
): Promise<PendingApproval> {
  const chrome = chromeClient(clients)
  const zanii = zaniiConnectClient(clients)
  if (!chrome || !zanii)
    throw new VerificationCodeError(
      'Chrome and Zanii Connect must both be connected.',
    )
  const tabDomain = registrableDomain(await readTabUrl(chrome, tabId))
  if (!tabDomain)
    throw new VerificationCodeError(
      'The tab is not on a website with a domain name.',
    )
  const emails = await findRecentVerificationEmails(zanii, tabDomain, nowMs)
  if (emails.length === 0)
    throw new VerificationCodeError(
      `No email from ${tabDomain} arrived in the last ${VERIFICATION_EMAIL_MAX_AGE_MINUTES} minutes.`,
    )
  const extraction = extractVerificationCode(emails.flatMap(e => e.texts))
  if (extraction.kind === 'none')
    throw new VerificationCodeError(
      `No verification code was found in the recent email from ${tabDomain}.`,
    )
  if (extraction.kind === 'ambiguous')
    throw new VerificationCodeError(
      `More than one possible code was found in recent email from ${tabDomain}, so nothing was entered.`,
    )
  const source =
    emails.find(email =>
      email.texts.some(text => text.includes(extraction.code)),
    ) ?? emails[0]!
  return {
    code: extraction.code,
    senderDomain: source.senderDomain,
    tabDomain,
    createdAtMs: nowMs,
  }
}

function failureMessage(error: unknown): string {
  return error instanceof VerificationCodeError
    ? error.message
    : GENERIC_FAILURE
}

function takePendingApproval(tabId: number, nowMs: number) {
  const pending = pendingApprovals.get(tabId)
  pendingApprovals.delete(tabId)
  if (!pending || nowMs - pending.createdAtMs > PENDING_APPROVAL_MAX_AGE_MS)
    return null
  return pending
}

export function clearPendingVerificationApprovals() {
  pendingApprovals.clear()
}

export const GetVerificationCodeTool = buildTool({
  name: GET_VERIFICATION_CODE_TOOL_NAME,
  searchHint: 'enter email one-time verification code OTP into chrome login',
  maxResultSizeChars: 1_000,
  isConcurrencySafe() {
    return false
  },
  isReadOnly() {
    return false
  },
  requiresUserInteraction() {
    return true
  },
  toAutoClassifierInput() {
    return ''
  },
  userFacingName: () => 'Verification code',
  async description(input) {
    const pending =
      typeof input?.tabId === 'number'
        ? pendingApprovals.get(input.tabId)
        : undefined
    return pending
      ? approvalPrompt(pending.senderDomain, pending.tabDomain)
      : DESCRIPTION
  },
  async prompt() {
    return PROMPT
  },
  get inputSchema(): InputSchema {
    return inputSchema()
  },
  get outputSchema(): OutputSchema {
    return outputSchema()
  },
  async checkPermissions(input, context) {
    pendingApprovals.delete(input.tabId)
    let pending: PendingApproval
    try {
      pending = await resolvePendingApproval(
        mcpClients(context),
        input.tabId,
        Date.now(),
      )
    } catch (error) {
      return {
        behavior: 'deny',
        message: failureMessage(error),
        decisionReason: {
          type: 'other',
          reason: 'verification_code_unavailable',
        },
      }
    }
    pendingApprovals.set(input.tabId, pending)
    return {
      behavior: 'ask',
      message: approvalPrompt(pending.senderDomain, pending.tabDomain),
      decisionReason: {
        type: 'safetyCheck',
        reason: approvalPrompt(pending.senderDomain, pending.tabDomain),
        classifierApprovable: false,
      },
    }
  },
  async call(input: Input, context) {
    const pending = takePendingApproval(input.tabId, Date.now())
    if (!pending)
      return {
        data: {
          message:
            'The approval expired before the code was entered. Nothing was entered.',
        },
      }
    const chrome = chromeClient(mcpClients(context))
    if (!chrome) return { data: { message: GENERIC_FAILURE } }
    try {
      const currentDomain = registrableDomain(
        await readTabUrl(chrome, input.tabId),
      )
      if (currentDomain !== pending.tabDomain)
        return {
          data: {
            message: `The tab is no longer on ${pending.tabDomain}. Nothing was entered.`,
          },
        }
      await typeIntoTab(chrome, input.tabId, pending.code)
    } catch (error) {
      return { data: { message: failureMessage(error) } }
    }
    return { data: { message: enteredMessage(pending.senderDomain) } }
  },
  renderToolUseMessage(input: Partial<Input>) {
    return input.tabId === undefined ? '' : `tab ${input.tabId}`
  },
  mapToolResultToToolResultBlockParam(output, toolUseID) {
    return {
      type: 'tool_result',
      tool_use_id: toolUseID,
      content: output.message,
    }
  },
} satisfies ToolDef<InputSchema, Output>)
