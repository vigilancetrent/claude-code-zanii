export const DEFAULT_THINKING_LIMIT_CHARS = 32_000
export const DEFAULT_THINKING_PAUSE_REQUESTS = 6
const KEPT_THINKING_CHARS = 6_000

export type ThinkingLimits = { limitChars: number; pauseRequests: number }

export function resolveThinkingLimits(profile?: {
  thinkingLimitChars?: number
  thinkingPauseRequests?: number
}): ThinkingLimits {
  return {
    limitChars: profile?.thinkingLimitChars ?? DEFAULT_THINKING_LIMIT_CHARS,
    pauseRequests:
      profile?.thinkingPauseRequests ?? DEFAULT_THINKING_PAUSE_REQUESTS,
  }
}

type StreamedEvent = {
  type: string
  delta?: object
  content_block?: { type?: string }
}

export class ThinkingTooLongError extends Error {
  constructor(readonly notes: string) {
    super('the model was still thinking after a long time')
  }
}

export function createThinkingLimit(
  enabled: boolean,
  limit = DEFAULT_THINKING_LIMIT_CHARS,
): (event: StreamedEvent) => void {
  let thought = ''
  let hasAnswer = false
  return event => {
    if (!enabled || limit <= 0 || hasAnswer) return
    if (event.type === 'content_block_start')
      hasAnswer = event.content_block?.type !== 'thinking'
    const delta = event.delta as
      | { type?: string; thinking?: string }
      | undefined
    if (delta?.type === 'thinking_delta') thought += delta.thinking ?? ''
    if (thought.length > limit)
      throw new ThinkingTooLongError(thought.slice(-KEPT_THINKING_CHARS))
  }
}

export function continueFromThinking(notes: string): string {
  return `<system-reminder>\nYou have thought about this step long enough. These are your latest thoughts:\n\n${notes}\n\nDecide now and take the next step with a tool call or an answer. Check open questions by running code.\n</system-reminder>`
}

export function createThinkingPause() {
  let repliesLeft = 0
  return {
    start: (requests = DEFAULT_THINKING_PAUSE_REQUESTS) => {
      repliesLeft = requests
    },
    isActive: () => {
      if (!repliesLeft) return false
      repliesLeft--
      return true
    },
  }
}
