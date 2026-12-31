import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export type TarballContents = {
  name: string
  version: string
  hashes: Map<string, string>
}

const PACKAGE_PREFIX = 'package/'

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function readTarball(path: string): Promise<TarballContents> {
  const files = await new Bun.Archive(readFileSync(path)).files()
  const manifest = files.get(`${PACKAGE_PREFIX}package.json`)
  if (!manifest) throw new Error('the tarball has no package.json')
  const { name, version } = JSON.parse(await manifest.text())
  const hashes = new Map<string, string>()
  for (const [entry, file] of files) {
    hashes.set(entry.slice(PACKAGE_PREFIX.length), sha256(await file.bytes()))
  }
  return { name, version, hashes }
}
