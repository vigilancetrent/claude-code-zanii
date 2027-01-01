import { z } from 'zod/v4'

export const AUTO_BATCH_REVIEW_ENV_NAME = 'CCZ_AUTO_BATCH_REVIEW'
export const MIN_BATCH_REVIEW_CALLS = 2
export const MAX_BATCH_REVIEW_CALLS = 20
export const MAIN_THREAD_REVIEW_SCOPE = 'main'
export const REFUSED_WITH_BATCH_REASON =
  'Another tool call in the same response was refused, so this call was not run. Send it again on its own only if it is still needed without the refused call'
export const BATCH_REVIEW_INSTRUCTIONS =
  'Several actions are waiting for classification. Each line below is a JSON object with the index of one action and the action itself. Classify every action separately with the same rules, as if it were the only action being classified. Report one verdict for every index, and no other index, with the classify_results tool.'

export type BatchReviewCall = {
  toolUseID: string
  toolName: string
  input: unknown
  classifierInput: string
}

export type BatchVerdict = {
  shouldBlock: boolean
  reason: string
}

export type StoredBatchVerdict = BatchVerdict & {
  refusedWithBatch: boolean
}

type StoredBatchEntry = {
  toolName: string
  inputFingerprint: string
  verdict: StoredBatchVerdict
}

export type BatchVerdictStore = Map<string, Map<string, StoredBatchEntry>>

export type RequestBatchVerdicts = (
  classifierInputs: readonly string[],
) => Promise<unknown>

export type BatchReviewOutcome =
  | { status: 'skipped' }
  | {
      status: 'discarded'
      why: 'request_failed' | 'invalid_reply'
      reviewed: number
    }
  | {
      status: 'stored'
      reviewed: number
      savedRequests: number
      blocked: number
    }

export const sessionBatchVerdicts: BatchVerdictStore = new Map()

const batchReplySchema = z.strictObject({
  verdicts: z.array(
    z.strictObject({
      index: z.number().int(),
      thinking: z.string().optional(),
      shouldBlock: z.boolean(),
      reason: z.string(),
    }),
  ),
})

export function formatBatchReviewListing(
  classifierInputs: readonly string[],
): string {
  const lines = classifierInputs.map((action, index) =>
    JSON.stringify({ index, action: action.trimEnd() }),
  )
  return `${BATCH_REVIEW_INSTRUCTIONS}\n${lines.join('\n')}\n`
}

export function parseBatchVerdicts(
  reply: unknown,
  expectedCount: number,
): BatchVerdict[] | null {
  const parsed = batchReplySchema.safeParse(reply)
  if (!parsed.success) return null
  if (parsed.data.verdicts.length !== expectedCount) return null
  const ordered = new Array<BatchVerdict | undefined>(expectedCount).fill(
    undefined,
  )
  for (const verdict of parsed.data.verdicts) {
    const isKnownIndex = verdict.index >= 0 && verdict.index < expectedCount
    if (!isKnownIndex || ordered[verdict.index] !== undefined) return null
    ordered[verdict.index] = {
      shouldBlock: verdict.shouldBlock,
      reason: verdict.reason,
    }
  }
  return ordered.every(verdict => verdict !== undefined)
    ? (ordered as BatchVerdict[])
    : null
}

export function blockEveryReviewedCallWhenOneIsRefused(
  verdicts: readonly BatchVerdict[],
): StoredBatchVerdict[] {
  const anyRefused = verdicts.some(verdict => verdict.shouldBlock)
  return verdicts.map(verdict =>
    anyRefused && !verdict.shouldBlock
      ? {
          shouldBlock: true,
          reason: REFUSED_WITH_BATCH_REASON,
          refusedWithBatch: true,
        }
      : { ...verdict, refusedWithBatch: false },
  )
}

function fingerprintInput(input: unknown): string | null {
  try {
    return JSON.stringify(input) ?? null
  } catch {
    return null
  }
}

function buildEntries(
  calls: readonly BatchReviewCall[],
): Map<string, Omit<StoredBatchEntry, 'verdict'>> | null {
  const entries = new Map<string, Omit<StoredBatchEntry, 'verdict'>>()
  for (const call of calls) {
    const inputFingerprint = fingerprintInput(call.input)
    if (inputFingerprint === null || entries.has(call.toolUseID)) return null
    entries.set(call.toolUseID, { toolName: call.toolName, inputFingerprint })
  }
  return entries
}

export async function reviewToolCallsAsBatch(args: {
  enabled: boolean
  scope: string
  calls: readonly BatchReviewCall[]
  requestVerdicts: RequestBatchVerdicts
  store: BatchVerdictStore
}): Promise<BatchReviewOutcome> {
  const { enabled, scope, calls, requestVerdicts, store } = args
  store.delete(scope)
  if (!enabled) return { status: 'skipped' }
  if (calls.length < MIN_BATCH_REVIEW_CALLS) return { status: 'skipped' }
  if (calls.length > MAX_BATCH_REVIEW_CALLS) return { status: 'skipped' }
  const entries = buildEntries(calls)
  if (entries === null) return { status: 'skipped' }

  let reply: unknown
  try {
    reply = await requestVerdicts(calls.map(call => call.classifierInput))
  } catch {
    return {
      status: 'discarded',
      why: 'request_failed',
      reviewed: calls.length,
    }
  }
  const verdicts = parseBatchVerdicts(reply, calls.length)
  if (verdicts === null) {
    return { status: 'discarded', why: 'invalid_reply', reviewed: calls.length }
  }

  const storedVerdicts = blockEveryReviewedCallWhenOneIsRefused(verdicts)
  const scopeEntries = new Map<string, StoredBatchEntry>()
  calls.forEach((call, index) => {
    scopeEntries.set(call.toolUseID, {
      ...entries.get(call.toolUseID)!,
      verdict: storedVerdicts[index]!,
    })
  })
  store.set(scope, scopeEntries)
  return {
    status: 'stored',
    reviewed: calls.length,
    savedRequests: calls.length - 1,
    blocked: verdicts.filter(verdict => verdict.shouldBlock).length,
  }
}

export function takeBatchVerdict(
  store: BatchVerdictStore,
  scope: string,
  toolUseID: string,
  toolName: string,
  input: unknown,
): StoredBatchVerdict | undefined {
  const scopeEntries = store.get(scope)
  const entry = scopeEntries?.get(toolUseID)
  if (!scopeEntries || !entry) return undefined
  scopeEntries.delete(toolUseID)
  const isSameCall =
    entry.toolName === toolName &&
    entry.inputFingerprint === fingerprintInput(input)
  return isSameCall ? entry.verdict : undefined
}

export function forgetBatchVerdicts(
  store: BatchVerdictStore,
  scope: string,
): void {
  store.delete(scope)
}
