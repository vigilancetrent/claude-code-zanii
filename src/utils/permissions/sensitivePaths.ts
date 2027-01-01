export const SENSITIVE_FILE_NAMES = [
  '.env',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  '.npmrc',
  '.netrc',
  '.git-credentials',
  '.credentials.json',
] as const

export const SENSITIVE_FILE_NAME_PREFIXES = ['.env.'] as const

export const ENV_TEMPLATE_FILE_NAMES = [
  '.env.example',
  '.env.sample',
  '.env.template',
] as const

export const SENSITIVE_FILE_EXTENSIONS = [
  '.pem',
  '.key',
  '.p12',
  '.pfx',
] as const

export const SENSITIVE_DIRECTORY_NAMES = [
  '.ssh',
  '.aws',
  '.gnupg',
  '.azure',
  '.kube',
] as const

export const SENSITIVE_FILES_IN_DIRECTORY = [
  { directory: '.docker', fileName: 'config.json' },
] as const

const PATH_SEPARATORS = /[\\/]+/
const TRAILING_DOTS_AND_SPACES = /[.\s]+$/

function normalizeSegment(segment: string): string {
  return segment.toLowerCase().replace(TRAILING_DOTS_AND_SPACES, '')
}

function includesName(names: readonly string[], name: string): boolean {
  return names.includes(name)
}

function isSensitiveFileName(fileName: string): boolean {
  if (includesName(ENV_TEMPLATE_FILE_NAMES, fileName)) return false
  if (includesName(SENSITIVE_FILE_NAMES, fileName)) return true
  if (SENSITIVE_FILE_NAME_PREFIXES.some(prefix => fileName.startsWith(prefix)))
    return true
  return SENSITIVE_FILE_EXTENSIONS.some(extension =>
    fileName.endsWith(extension),
  )
}

export function isSensitivePath(path: string): boolean {
  const segments = path
    .split(PATH_SEPARATORS)
    .map(normalizeSegment)
    .filter(segment => segment.length > 0)
  const fileName = segments.at(-1)
  if (fileName === undefined) return false
  if (
    segments.some(segment => includesName(SENSITIVE_DIRECTORY_NAMES, segment))
  )
    return true
  if (isSensitiveFileName(fileName)) return true
  return SENSITIVE_FILES_IN_DIRECTORY.some(
    entry => fileName === entry.fileName && segments.at(-2) === entry.directory,
  )
}

export function sensitiveFileExclusionGlobs(): string[] {
  return [
    ...SENSITIVE_FILE_NAMES.map(name => `!**/${name}`),
    ...SENSITIVE_FILE_NAME_PREFIXES.map(prefix => `!**/${prefix}*`),
    ...SENSITIVE_FILE_EXTENSIONS.map(extension => `!**/*${extension}`),
    ...SENSITIVE_DIRECTORY_NAMES.map(directory => `!**/${directory}/**`),
    ...SENSITIVE_FILES_IN_DIRECTORY.map(
      entry => `!**/${entry.directory}/${entry.fileName}`,
    ),
    ...ENV_TEMPLATE_FILE_NAMES.map(name => `**/${name}`),
  ]
}
