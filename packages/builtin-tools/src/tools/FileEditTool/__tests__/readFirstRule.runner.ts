import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { FileWriteTool } from '../../FileWriteTool/FileWriteTool.js'
import { MultiEditTool } from '../../MultiEditTool/MultiEditTool.js'
import { FILE_NOT_READ_ERROR } from '../constants.js'
import { INDENTATION_NOTE } from '../editRepair.js'
import { FileEditTool } from '../FileEditTool.js'

let folder: string

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'ccz-read-first-'))
})

afterAll(() => {
  rmSync(folder, { recursive: true, force: true })
})

function existingFile(name: string, content: string): string {
  const path = join(folder, name)
  writeFileSync(path, content)
  return path
}

function sessionThatRead(...paths: string[]) {
  const readFileState = new Map(
    paths.map(path => [
      path,
      {
        content: readFileSync(path, 'utf8'),
        timestamp: Math.floor(statSync(path).mtimeMs),
        offset: undefined,
        limit: undefined,
      },
    ]),
  )
  return {
    readFileState,
    options: { mainLoopModel: 'test-model' },
    updateFileHistoryState: () => {},
    dynamicSkillDirTriggers: new Set<string>(),
  } as never
}

const parentMessage = { uuid: 'parent' } as never
const allow = (async () => ({ behavior: 'allow' })) as never

describe('read-first rule', () => {
  test('Write does not replace an existing file that was not read', async () => {
    const path = existingFile('write.txt', 'keep me\n')
    await expect(
      FileWriteTool.call(
        { file_path: path, content: 'replaced\n' },
        sessionThatRead(),
        allow,
        parentMessage,
      ),
    ).rejects.toThrow(FILE_NOT_READ_ERROR)
    expect(readFileSync(path, 'utf8')).toBe('keep me\n')
  })

  test('Edit does not change an existing file that was not read', async () => {
    const path = existingFile('edit.txt', 'keep me\n')
    await expect(
      FileEditTool.call(
        { file_path: path, old_string: 'keep', new_string: 'lose' } as never,
        sessionThatRead(),
        allow,
        parentMessage,
      ),
    ).rejects.toThrow(FILE_NOT_READ_ERROR)
    expect(readFileSync(path, 'utf8')).toBe('keep me\n')
  })

  test('MultiEdit does not change an existing file that was not read', async () => {
    const path = existingFile('multi.txt', 'keep me\n')
    await expect(
      MultiEditTool.call(
        {
          file_path: path,
          edits: [{ old_string: 'keep', new_string: 'lose' }],
        } as never,
        sessionThatRead(),
        allow,
        parentMessage,
      ),
    ).rejects.toThrow(FILE_NOT_READ_ERROR)
    expect(readFileSync(path, 'utf8')).toBe('keep me\n')
  })

  test('Write creates a new file without a read', async () => {
    const path = join(folder, 'new.txt')
    await FileWriteTool.call(
      { file_path: path, content: 'fresh\n' },
      sessionThatRead(),
      allow,
      parentMessage,
    )
    expect(readFileSync(path, 'utf8')).toBe('fresh\n')
  })

  test('Edit changes a file that was read, and reports a repaired match', async () => {
    const path = existingFile('read.txt', 'if (a) {\n\tgo()\n}\n')
    const result = await FileEditTool.call(
      {
        file_path: path,
        old_string: '    go()',
        new_string: '    stop()',
      } as never,
      sessionThatRead(path),
      allow,
      parentMessage,
    )
    expect(readFileSync(path, 'utf8')).toBe('if (a) {\n\tstop()\n}\n')
    const block = FileEditTool.mapToolResultToToolResultBlockParam(
      result.data as never,
      'id',
    )
    expect(block.content).toContain(`Note: old_string ${INDENTATION_NOTE}.`)
  })
})
