import { describe, expect, test } from 'bun:test'

function fakeChrome() {
  const handler = {
    get: (_target, name) => (name === 'then' ? undefined : fake),
    apply: () => fake,
  }
  const fake = new Proxy(() => {}, handler)
  return fake
}

globalThis.chrome = fakeChrome()

describe('extension background modules', () => {
  test('every module loads and the entry file wires up without errors', async () => {
    await import('../../chrome-extension/background/main.js')
    const { runTool } = await import(
      '../../chrome-extension/background/tools.js'
    )
    await expect(runTool('no_such_tool', {})).rejects.toThrow('Unknown tool')
    await expect(runTool('gif_creator', {})).rejects.toThrow('not supported')
    await expect(runTool('toString', {})).rejects.toThrow('Unknown tool')
  })

  test('notes for a tab are added to its next result, once', async () => {
    const { addTabNote, text, withTabNotes } = await import(
      '../../chrome-extension/background/result.js'
    )
    addTabNote(7, 'A dialog appeared.')
    const first = withTabNotes(text('Clicked.'), 7)
    expect(first.content.map(item => item.text)).toEqual([
      'Clicked.',
      'A dialog appeared.',
    ])
    expect(withTabNotes(text('Clicked.'), 7).content).toHaveLength(1)
  })
})
