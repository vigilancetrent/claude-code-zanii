import { readFileSync } from 'fs'
import { truncateEntrypointContent } from './memdir.js'
import {
  getAutoMemEntrypoint,
  getAutoMemPath,
  isAutoMemoryEnabled,
} from './paths.js'

export function loadSubagentMemorySection(): string | null {
  if (!isAutoMemoryEnabled()) return null
  let index: string
  try {
    index = readFileSync(getAutoMemEntrypoint(), 'utf8').trim()
  } catch {
    return null
  }
  if (!index) return null
  const { content } = truncateEntrypointContent(index)
  return `# Project memory
The main conversation keeps notes about this project in ${getAutoMemPath()}. This is the index. Read a note file when its line is relevant to your task. Do not write to this folder: report what you learned and the main conversation decides what to keep.

${content}`
}
