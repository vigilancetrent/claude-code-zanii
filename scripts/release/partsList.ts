import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  createLicenseFinder,
  findBundledPackages,
} from './installedPackages.ts'
import { findRuntimePackages, readLockfile } from './lockfile.ts'
import type { TarballContents } from './tarball.ts'

type Inclusion = 'bundled' | 'runtime-dependency'

type Part = {
  name: string
  version: string | null
  license: string | null
  integrity: string | null
  isWorkspace: boolean
  inclusions: Set<Inclusion>
}

const NATIVE_FILES_DIR = 'dist/vendor/'
const INCLUSION_PROPERTY = 'ccz:inclusion'
const SPDX_IDS = new Set([
  '0BSD',
  'Apache-2.0',
  'Artistic-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BlueOak-1.0.0',
  'CC-BY-4.0',
  'CC0-1.0',
  'ISC',
  'LGPL-3.0-or-later',
  'MIT',
  'MIT-0',
  'MPL-2.0',
  'Python-2.0',
  'Unlicense',
  'WTFPL',
  'Zlib',
])
const SPDX_EXPRESSION = / (AND|OR|WITH) /

function describeLicense(license: string) {
  if (SPDX_IDS.has(license)) return [{ license: { id: license } }]
  if (SPDX_EXPRESSION.test(license)) return [{ expression: license }]
  return [{ license: { name: license } }]
}

function packageUrl(name: string, version: string): string {
  return `pkg:npm/${name.replace('@', '%40')}@${encodeURIComponent(version)}`
}

function integrityToHex(integrity: string): string {
  return Buffer.from(integrity.slice('sha512-'.length), 'base64').toString(
    'hex',
  )
}

function collectParts(projectRoot: string, tarball: TarballContents): Part[] {
  const lock = readLockfile(join(projectRoot, 'bun.lock'))
  const findLicense = createLicenseFinder(projectRoot)
  const integrityByIdentity = new Map(
    [...lock.packages.values()].map(locked => [
      `${locked.name}@${locked.version}`,
      locked.integrity,
    ]),
  )
  const parts = new Map<string, Part>()
  for (const bundled of findBundledPackages(projectRoot, tarball)) {
    const identity = `${bundled.name}@${bundled.version}`
    if (!bundled.isWorkspace && !integrityByIdentity.has(identity)) {
      throw new Error(`${identity} is bundled but not in bun.lock`)
    }
    parts.set(identity, {
      ...bundled,
      integrity: integrityByIdentity.get(identity) ?? null,
      inclusions: new Set(['bundled']),
    })
  }
  for (const { name, version, integrity } of findRuntimePackages(lock)) {
    const identity = `${name}@${version}`
    const known = parts.get(identity)
    if (known) {
      known.inclusions.add('runtime-dependency')
      continue
    }
    parts.set(identity, {
      name,
      version,
      integrity,
      license: findLicense(name, version),
      isWorkspace: false,
      inclusions: new Set(['runtime-dependency']),
    })
  }
  return [...parts.values()].sort((left, right) =>
    `${left.name}@${left.version}` < `${right.name}@${right.version}` ? -1 : 1,
  )
}

function describePart(part: Part) {
  const { name, version, license, integrity } = part
  const isPublic = !part.isWorkspace && version !== null
  const reference = isPublic ? packageUrl(name, version) : `workspace:${name}`
  return {
    type: 'library',
    'bom-ref': reference,
    name,
    ...(version && { version }),
    ...(isPublic && { purl: reference }),
    ...(integrity && {
      hashes: [{ alg: 'SHA-512', content: integrityToHex(integrity) }],
    }),
    ...(license && { licenses: describeLicense(license) }),
    properties: [...part.inclusions].map(value => ({
      name: INCLUSION_PROPERTY,
      value,
    })),
  }
}

function describeNativeFiles(tarball: TarballContents) {
  return [...tarball.hashes]
    .filter(([file]) => file.startsWith(NATIVE_FILES_DIR))
    .map(([file, hash]) => ({
      type: 'file',
      'bom-ref': `file:${file}`,
      name: file,
      hashes: [{ alg: 'SHA-256', content: hash }],
    }))
}

export function buildPartsList(projectRoot: string, tarball: TarballContents) {
  const { name, version } = tarball
  return {
    $schema: 'http://cyclonedx.org/schema/bom-1.6.schema.json',
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: `urn:uuid:${randomUUID()}`,
    version: 1,
    metadata: {
      timestamp: new Date().toISOString(),
      component: {
        type: 'application',
        'bom-ref': packageUrl(name, version),
        name,
        version,
        purl: packageUrl(name, version),
      },
    },
    components: [
      ...collectParts(projectRoot, tarball).map(describePart),
      ...describeNativeFiles(tarball),
    ],
  }
}
