const tabNotes = new Map()

export function text(value) {
  return { content: [{ type: 'text', text: String(value) }] }
}

export function addTabNote(tabId, note) {
  tabNotes.set(tabId, [...(tabNotes.get(tabId) ?? []), note])
}

export function withTabNotes(result, tabId) {
  const notes = tabNotes.get(tabId)
  if (!notes?.length) return result
  tabNotes.delete(tabId)
  return {
    ...result,
    content: [...result.content, { type: 'text', text: notes.join('\n') }],
  }
}
