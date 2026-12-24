// highlight.js's type defs carry `/// <reference lib="dom" />`. SSETransport,
// mcp/client, ssh, dumpPrompts use DOM types (TextDecodeOptions, RequestInfo)
// that only typecheck because the hljs import below pulls lib.dom in.
// tsconfig has lib: ["ESNext"] only — this ref preserves the status quo.
/// <reference lib="dom" />

import { extname } from 'path'
// Static import — dynamic import('highlight.js') fails in Bun --compile mode
// because module resolution points to the internal bunfs binary path.
import hljs from 'highlight.js'

export type CliHighlight = {
  highlight: typeof import('cli-highlight').highlight
  supportsLanguage: typeof import('cli-highlight').supportsLanguage
}

// One promise shared by Fallback.tsx, markdown.ts, events.ts, getLanguageName.
let cliHighlightPromise: Promise<CliHighlight | null> | undefined

let loadedGetLanguage:
  | ((name: string) => { name?: string } | undefined)
  | undefined

export const MAX_HIGHLIGHT_LINE_LENGTH = 2_000
export const MAX_HIGHLIGHT_TOTAL_LENGTH = 200_000

export function isTooLongToHighlight(code: string): boolean {
  if (code.length > MAX_HIGHLIGHT_TOTAL_LENGTH) return true
  if (code.length <= MAX_HIGHLIGHT_LINE_LENGTH) return false
  let lineStart = 0
  while (lineStart < code.length) {
    const newline = code.indexOf('\n', lineStart)
    const lineEnd = newline === -1 ? code.length : newline
    if (lineEnd - lineStart > MAX_HIGHLIGHT_LINE_LENGTH) return true
    lineStart = lineEnd + 1
  }
  return false
}

async function loadCliHighlight(): Promise<CliHighlight | null> {
  try {
    const cliHighlight = await import('cli-highlight')
    // highlight.js CJS interop: `export =` wraps in .default under ESM
    const hljsMod = hljs as {
      getLanguage?: typeof loadedGetLanguage
      default?: typeof hljs
    }
    loadedGetLanguage = hljsMod.getLanguage ?? hljsMod.default?.getLanguage
    return {
      highlight: (code, options) =>
        isTooLongToHighlight(code)
          ? code
          : cliHighlight.highlight(code, options),
      supportsLanguage: cliHighlight.supportsLanguage,
    }
  } catch {
    return null
  }
}

export function getCliHighlightPromise(): Promise<CliHighlight | null> {
  cliHighlightPromise ??= loadCliHighlight()
  return cliHighlightPromise
}

/**
 * eg. "foo/bar.ts" → "TypeScript". Awaits the shared cli-highlight load,
 * then reads highlight.js's language registry. All callers are telemetry
 * (OTel counter attributes, permission-dialog unary events) — none block
 * on this, they fire-and-forget or the consumer already handles Promise<string>.
 */
export async function getLanguageName(file_path: string): Promise<string> {
  await getCliHighlightPromise()
  const ext = extname(file_path).slice(1)
  if (!ext) return 'unknown'
  return loadedGetLanguage?.(ext)?.name ?? 'unknown'
}
