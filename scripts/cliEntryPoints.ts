import { chmod, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const BUN_ENTRY = '#!/usr/bin/env bun\nimport "./cli.js"\n'

const NODE_ENTRY = `#!/usr/bin/env node
import { setFlagsFromString } from "node:v8"
setFlagsFromString("--semi-space-growth-factor=1")
await import("./cli.js")
`

export async function writeCliEntryPoints(outdir: string): Promise<void> {
  const entries = { 'cli-bun.js': BUN_ENTRY, 'cli-node.js': NODE_ENTRY }
  for (const [name, content] of Object.entries(entries)) {
    const path = join(outdir, name)
    await writeFile(path, content)
    await chmod(path, 0o755)
  }
}
