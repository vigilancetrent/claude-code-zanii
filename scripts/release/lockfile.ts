import { readFileSync } from 'node:fs'

type DependencyMap = Record<string, string>

type PackageInfo = {
  dependencies?: DependencyMap
  optionalDependencies?: DependencyMap
  peerDependencies?: DependencyMap
  optionalPeers?: string[]
}

export type LockedPackage = {
  key: string
  name: string
  version: string
  integrity: string | null
  dependencyNames: string[]
}

export type Lockfile = {
  packages: Map<string, LockedPackage>
  runtimeDependencyNames: string[]
}

const NAME_IN_PATH = /@[^/]+\/[^/]+|[^/]+/g

function parsePackage(key: string, entry: unknown[]): LockedPackage {
  const identity = String(entry[0])
  const separator = identity.indexOf('@', 1)
  const info = (entry.find(part => typeof part === 'object' && part !== null) ??
    {}) as PackageInfo
  const optionalPeers = new Set(info.optionalPeers)
  const integrity = entry.find(
    part => typeof part === 'string' && part.startsWith('sha512-'),
  )
  return {
    key,
    name: identity.slice(0, separator),
    version: identity.slice(separator + 1),
    integrity: integrity === undefined ? null : String(integrity),
    dependencyNames: [
      ...Object.keys(info.dependencies ?? {}),
      ...Object.keys(info.optionalDependencies ?? {}),
      ...Object.keys(info.peerDependencies ?? {}).filter(
        name => !optionalPeers.has(name),
      ),
    ],
  }
}

export function readLockfile(path: string): Lockfile {
  const lock = Bun.JSONC.parse(readFileSync(path, 'utf8')) as {
    workspaces: Record<string, PackageInfo>
    packages: Record<string, unknown[]>
  }
  const root = lock.workspaces['']
  if (!root) throw new Error('the lock file has no root workspace')
  return {
    packages: new Map(
      Object.entries(lock.packages).map(([key, entry]) => [
        key,
        parsePackage(key, entry),
      ]),
    ),
    runtimeDependencyNames: [
      ...Object.keys(root.dependencies ?? {}),
      ...Object.keys(root.optionalDependencies ?? {}),
    ],
  }
}

function resolveDependency(
  lock: Lockfile,
  parentKey: string,
  name: string,
): LockedPackage | null {
  const parents = parentKey.match(NAME_IN_PATH) ?? []
  for (let depth = parents.length; depth >= 0; depth -= 1) {
    const key = [...parents.slice(0, depth), name].join('/')
    const found = lock.packages.get(key)
    if (found) return found
  }
  return null
}

export function findRuntimePackages(lock: Lockfile): LockedPackage[] {
  const found = new Map<string, LockedPackage>()
  const waiting = lock.runtimeDependencyNames.map(name => ({
    parentKey: '',
    name,
  }))
  for (let next = waiting.pop(); next; next = waiting.pop()) {
    const locked = resolveDependency(lock, next.parentKey, next.name)
    if (!locked) throw new Error(`${next.name} is not in the lock file`)
    if (found.has(locked.key)) continue
    found.set(locked.key, locked)
    for (const name of locked.dependencyNames) {
      waiting.push({ parentKey: locked.key, name })
    }
  }
  return [...found.values()]
}
