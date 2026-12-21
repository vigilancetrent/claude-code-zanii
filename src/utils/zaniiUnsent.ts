import type { RecordFieldsV2 } from '@zanii/sdk/v2'
import {
  appendFileSync,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs'
import { join } from 'node:path'
import { getClaudeConfigHomeDir } from './envUtils.js'

export type UnsentRecord = { fields: RecordFieldsV2; id?: string }

const MAX_FILE_BYTES = 1_000_000

function unsentPath(): string {
  return join(getClaudeConfigHomeDir(), 'zanii-unsent.jsonl')
}

export function saveUnsent(records: UnsentRecord[]): void {
  const path = unsentPath()
  if (!records.length) return
  if (existsSync(path) && statSync(path).size > MAX_FILE_BYTES) return
  const lines = records.map(record => `${JSON.stringify(record)}\n`)
  appendFileSync(path, lines.join(''), { mode: 0o600 })
}

export function takeUnsent(): UnsentRecord[] {
  const path = unsentPath()
  if (!existsSync(path)) return []
  const claimed = `${path}.${process.pid}`
  try {
    renameSync(path, claimed)
  } catch {
    return []
  }
  const lines = readFileSync(claimed, 'utf8').split('\n').filter(Boolean)
  rmSync(claimed)
  return lines.flatMap(line => {
    try {
      return [JSON.parse(line) as UnsentRecord]
    } catch {
      return []
    }
  })
}
