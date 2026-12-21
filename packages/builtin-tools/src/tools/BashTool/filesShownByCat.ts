import { readFile, stat } from 'fs/promises'
import type { ToolUseContext } from 'src/Tool.js'
import { getCwd } from 'src/utils/cwd.js'
import { expandPath } from 'src/utils/path.js'
import { getMaxOutputLength } from 'src/utils/shell/outputLimits.js'

const MAX_FILES = 10
const PLAIN_CAT =
  /^cat((?:\s+(?:"[^"$`\\*?]+"|'[^']+'|[^\s"'$`|&;<>(){}*?-][^\s"'$`|&;<>(){}*?\\]*))+)\s*$/

export function pathsShownByCat(command: string): string[] {
  if (/<<|\n/.test(command)) return []
  return command
    .split(/&&|;/)
    .map(part => PLAIN_CAT.exec(part.trim())?.[1])
    .filter(paths => paths !== undefined)
    .flatMap(paths => paths.match(/"[^"]+"|'[^']+'|\S+/g) ?? [])
    .map(path => path.replace(/^(["'])(.*)\1$/, '$2'))
    .slice(0, MAX_FILES)
}

const withLf = (text: string) => text.replaceAll('\r\n', '\n')

export async function rememberFilesShownByCat(
  command: string,
  output: string,
  readFileState: ToolUseContext['readFileState'],
  folder: string = getCwd(),
): Promise<void> {
  const shown = withLf(output)
  if (/(?:^|[;&]\s*)cd\s/.test(command) || shown.length >= getMaxOutputLength())
    return
  for (const path of pathsShownByCat(command)) {
    try {
      const fullPath = expandPath(path, folder)
      const { mtimeMs, size } = await stat(fullPath)
      if (size > shown.length * 4 + 4 || readFileState.has(fullPath)) continue
      const content = withLf(await readFile(fullPath, 'utf8'))
      if (!content.trim() || !shown.includes(content.trimEnd())) continue
      readFileState.set(fullPath, {
        content,
        timestamp: Math.floor(mtimeMs),
        offset: undefined,
        limit: undefined,
      })
    } catch {}
  }
}
