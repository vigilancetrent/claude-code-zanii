type PromptMessage = {
  type: string
  isMeta?: unknown
  message?: { content?: unknown }
}

export function textOfPrompt(prompt: unknown): string {
  if (typeof prompt === 'string') return prompt
  if (!Array.isArray(prompt)) return ''
  return prompt
    .map(block => (block as { text?: unknown }).text)
    .filter(text => typeof text === 'string')
    .join('\n')
}

function withBlock(content: unknown, block: string): unknown {
  if (Array.isArray(content)) {
    return [...content, { type: 'text', text: block }]
  }
  return `${typeof content === 'string' ? content : ''}\n\n${block}`
}

export function addToFirstUserMessage<T extends PromptMessage>(
  messages: T[],
  block: string,
): T[] {
  const position = messages.findIndex(
    ({ type, isMeta }) => type === 'user' && !isMeta,
  )
  return messages.map((message, index) =>
    index === position
      ? {
          ...message,
          message: {
            ...message.message,
            content: withBlock(message.message?.content, block),
          },
        }
      : message,
  )
}
