import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { partialReadChanged } from '../attachments.js'

const REMOVE_WITH_RETRIES = {
  recursive: true,
  force: true,
  maxRetries: 10,
  retryDelay: 100,
}
const tempFolders: string[] = []

function createTempFolder(prefix: string): string {
  const folder = mkdtempSync(join(tmpdir(), prefix))
  tempFolders.push(folder)
  return folder
}

afterEach(() => {
  for (const folder of tempFolders.splice(0)) {
    rmSync(folder, REMOVE_WITH_RETRIES)
  }
})

describe('partialReadChanged', () => {
  test('tells the agent once when a file it read in part changes', async () => {
    const file = join(createTempFolder('prc-'), 'a.ts')
    writeFileSync(file, 'one')
    const state = {}
    expect(
      await partialReadChanged(state, file, file, Date.now() + 60_000),
    ).toBeNull()
    const first = await partialReadChanged(state, file, file, 0)
    expect(first).toMatchObject({ type: 'edited_text_file', filename: file })
    expect(await partialReadChanged(state, file, file, 0)).toBeNull()
    expect(await partialReadChanged({}, file, file, 0)).not.toBeNull()
  })

  test('a missing file gives no notice', async () => {
    expect(
      await partialReadChanged({}, 'x', join(tmpdir(), 'nope-404.ts'), 0),
    ).toBeNull()
  })
})
