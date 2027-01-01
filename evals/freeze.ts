import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const HASH_LENGTH = 16
const BUILDS_FOLDER = '.eval-builds'
const RECORD_FILE = 'build.json'
const LABEL_FORM = /^[\w.-]+$/

export type FrozenBuild = {
  label: string
  hash: string
  frozenAt: string
  source: string
}

export function hashFolder(folder: string): string {
  const hash = createHash('sha256')
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name))
    .sort()
  for (const file of files) {
    hash.update(relative(folder, file).replaceAll('\\', '/'))
    hash.update(readFileSync(file))
  }
  return hash.digest('hex').slice(0, HASH_LENGTH)
}

export function freezeBuild(
  label: string,
  source = 'dist',
  root = process.cwd(),
): { cli: string; record: FrozenBuild } {
  if (!LABEL_FORM.test(label))
    throw new Error(
      'The label may have letters, digits, dot, dash and underscore',
    )
  const from = resolve(root, source)
  if (!existsSync(join(from, 'cli.js')))
    throw new Error(`${from} has no cli.js. Run "bun run build" first.`)
  const folder = resolve(root, BUILDS_FOLDER, label)
  const to = join(folder, 'dist')
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(folder, { recursive: true })
  cpSync(from, to, { recursive: true })
  const record: FrozenBuild = {
    label,
    hash: hashFolder(to),
    frozenAt: new Date().toISOString(),
    source: from,
  }
  writeFileSync(
    join(folder, RECORD_FILE),
    `${JSON.stringify(record, null, 2)}\n`,
  )
  return { cli: join(to, 'cli.js'), record }
}

export function frozenBuildHash(cli: string): string {
  const dist = dirname(resolve(cli))
  const recordPath = join(dirname(dist), RECORD_FILE)
  if (!existsSync(recordPath)) return ''
  const record = JSON.parse(readFileSync(recordPath, 'utf8')) as FrozenBuild
  const now = hashFolder(dist)
  if (now !== record.hash)
    throw new Error(
      `The frozen build ${record.label} was changed after it was frozen (${record.hash} then, ${now} now). Freeze it again under a new label.`,
    )
  return now
}

if (import.meta.main) {
  const [label, source] = process.argv.slice(2)
  if (!label) {
    console.error('Use: bun evals/freeze.ts <label> [folder of the build]')
    process.exit(1)
  }
  const { cli, record } = freezeBuild(label, source)
  console.log(`Frozen ${record.source} as ${cli} (hash ${record.hash})`)
}
