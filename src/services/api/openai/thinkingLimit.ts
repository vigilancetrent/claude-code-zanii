const MAX_THINKING_CHARS = 32_000

type StreamedEvent = {
  type: string
  delta?: object
  content_block?: { type?: string }
}

export class ThinkingTooLongError extends Error {
  constructor() {
    super('the model was still thinking after a long time')
  }
}

export function createThinkingLimit(
  enabled: boolean,
  limit = MAX_THINKING_CHARS,
): (event: StreamedEvent) => void {
  let thought = 0
  let hasAnswer = false
  return event => {
    if (!enabled || hasAnswer) return
    if (event.type === 'content_block_start')
      hasAnswer = event.content_block?.type !== 'thinking'
    const delta = event.delta as
      | { type?: string; thinking?: string }
      | undefined
    if (delta?.type === 'thinking_delta') thought += delta.thinking?.length ?? 0
    if (thought > limit) throw new ThinkingTooLongError()
  }
}
