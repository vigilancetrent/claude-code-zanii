export function parseSelectedMemories(text: string): string[] | null {
  try {
    const parsed: unknown = JSON.parse(text)
    const selected = (parsed as { selected_memories?: unknown } | null)
      ?.selected_memories
    if (!Array.isArray(selected)) return null
    return selected.filter((name): name is string => typeof name === 'string')
  } catch {
    return null
  }
}
