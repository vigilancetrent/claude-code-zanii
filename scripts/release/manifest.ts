import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { buildPartsList } from './partsList.ts'
import { readTarball, sha256 } from './tarball.ts'

export const MANIFEST_FORMAT = 'ccz-release-manifest'
const MANIFEST_VERSION = 1

export type ReleaseManifest = {
  format: string
  manifest_version: number
  package: { name: string; version: string }
  git_commit: string
  git_clean: boolean
  bun_version: string
  node_version: string
  created_at: string
  files: { name: string; kind: string; sha256: string; bytes: number }[]
}

function runCommand(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, { cwd, encoding: 'utf8' }).trim()
}

function describeFile(path: string, kind: string) {
  const bytes = readFileSync(path)
  return {
    name: basename(path),
    kind,
    sha256: sha256(bytes),
    bytes: bytes.length,
  }
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
}

export async function createReleaseManifest(
  projectRoot: string,
  tarballPath: string,
): Promise<string> {
  const tarball = await readTarball(tarballPath)
  const project = JSON.parse(
    readFileSync(resolve(projectRoot, 'package.json'), 'utf8'),
  )
  if (project.name !== tarball.name || project.version !== tarball.version) {
    throw new Error(
      `the tarball is ${tarball.name}@${tarball.version}, not ${project.name}@${project.version}`,
    )
  }
  const basePath = tarballPath.replace(/\.tgz$/, '')
  const partsListPath = `${basePath}.parts.cdx.json`
  writeJson(partsListPath, buildPartsList(projectRoot, tarball))

  const manifest: ReleaseManifest = {
    format: MANIFEST_FORMAT,
    manifest_version: MANIFEST_VERSION,
    package: { name: tarball.name, version: tarball.version },
    git_commit: runCommand('git', ['rev-parse', 'HEAD'], projectRoot),
    git_clean: runCommand('git', ['status', '--porcelain'], projectRoot) === '',
    bun_version: Bun.version,
    node_version: runCommand('node', ['--version'], projectRoot),
    created_at: new Date().toISOString(),
    files: [
      describeFile(tarballPath, 'package'),
      describeFile(partsListPath, 'parts_list'),
    ],
  }
  const checksums = manifest.files.map(file => `${file.sha256}  ${file.name}\n`)
  writeFileSync(`${basePath}.sha256`, checksums.join(''))
  const manifestPath = `${basePath}.manifest.json`
  writeJson(manifestPath, manifest)
  return manifestPath
}

async function main(): Promise<void> {
  const tarballPath = process.argv[2]
  if (!tarballPath?.endsWith('.tgz')) {
    throw new Error('usage: bun run release:manifest <tarball.tgz>')
  }
  const projectRoot = resolve(import.meta.dir, '..', '..')
  const manifestPath = await createReleaseManifest(
    projectRoot,
    resolve(tarballPath),
  )
  console.log(`Wrote ${manifestPath}`)
}

if (import.meta.main) {
  main().catch(error => {
    console.error(`release:manifest: ${error.message}`)
    process.exit(1)
  })
}
