import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { sha256, type TarballContents } from './tarball.ts'

export type InstalledPackage = {
  name: string
  version: string | null
  license: string | null
  isWorkspace: boolean
}

const BUILD_DIR = 'dist'

function readLicense(manifest: Record<string, unknown>): string | null {
  const { license } = manifest
  if (typeof license === 'string') return license
  const type = (license as { type?: unknown } | undefined)?.type
  return typeof type === 'string' ? type : null
}

function readInstalledPackage(directory: string): InstalledPackage | null {
  const path = join(directory, 'package.json')
  if (!existsSync(path)) return null
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  if (typeof manifest.name !== 'string') return null
  return {
    name: manifest.name,
    version: manifest.version ?? null,
    license: readLicense(manifest),
    isWorkspace: !directory.split(/[\\/]/).includes('node_modules'),
  }
}

function createOwnerFinder(projectRoot: string) {
  const ownerByDirectory = new Map<string, InstalledPackage | null>()
  return function findOwner(directory: string): InstalledPackage | null {
    if (directory === projectRoot) return null
    if (dirname(directory) === directory) {
      throw new Error('a bundled source file is outside the project')
    }
    const known = ownerByDirectory.get(directory)
    if (known !== undefined) return known
    const owner =
      readInstalledPackage(directory) ?? findOwner(dirname(directory))
    ownerByDirectory.set(directory, owner)
    return owner
  }
}

function assertBuildMatchesTarball(
  projectRoot: string,
  file: string,
  hash: string,
): void {
  const path = join(projectRoot, file)
  if (!existsSync(path) || sha256(readFileSync(path)) !== hash) {
    throw new Error(
      `${file} in the tarball is not the one in ${BUILD_DIR}. Build and pack again.`,
    )
  }
}

export function findBundledPackages(
  projectRoot: string,
  tarball: TarballContents,
): InstalledPackage[] {
  const findOwner = createOwnerFinder(resolve(projectRoot))
  const bundled = new Map<string, InstalledPackage>()
  let mapCount = 0
  for (const [file, hash] of tarball.hashes) {
    if (!file.startsWith(`${BUILD_DIR}/`) || !file.endsWith('.js')) continue
    assertBuildMatchesTarball(projectRoot, file, hash)
    const mapPath = join(projectRoot, `${file}.map`)
    if (!existsSync(mapPath)) continue
    mapCount += 1
    const { sources } = JSON.parse(readFileSync(mapPath, 'utf8'))
    for (const source of sources as string[]) {
      const sourcePath = resolve(dirname(mapPath), source.replace(/\\/g, '/'))
      if (!existsSync(sourcePath)) {
        throw new Error(
          `bundled source is missing: ${relative(projectRoot, sourcePath)}`,
        )
      }
      const owner = findOwner(dirname(sourcePath))
      if (owner) bundled.set(`${owner.name}@${owner.version}`, owner)
    }
  }
  if (mapCount === 0) throw new Error(`${BUILD_DIR} has no source maps`)
  return [...bundled.values()]
}

export function createLicenseFinder(projectRoot: string) {
  const modules = join(projectRoot, 'node_modules')
  const store = join(modules, '.bun')
  const storeEntries = existsSync(store) ? readdirSync(store) : []
  return function findLicense(name: string, version: string): string | null {
    const storeName = `${name.replace('/', '+')}@${version}`
    const entry = storeEntries.find(
      candidate =>
        candidate === storeName || candidate.startsWith(`${storeName}+`),
    )
    const directory = entry
      ? join(store, entry, 'node_modules', name)
      : join(modules, name)
    const installed = readInstalledPackage(directory)
    return installed?.version === version ? installed.license : null
  }
}
