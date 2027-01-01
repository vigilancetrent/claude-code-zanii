import { basename } from 'path'

const ENV_FILE_PREFIX = '.env'
const ENV_TEMPLATE = /^\.env(?:\.[\w-]+)*\.(?:example|sample|template|dist)$/i
const SECRET_FOLDER = /(?:^|\/)(?:secrets|sectrets)\//i

export function toPosix(path: string): string {
  return path.replace(/\\/g, '/')
}

export function isSecretPath(path: string): boolean {
  const posixPath = toPosix(path)
  if (SECRET_FOLDER.test(posixPath)) return true
  const name = basename(posixPath)
  return name.startsWith(ENV_FILE_PREFIX) && !ENV_TEMPLATE.test(name)
}

export function isSecretFolder(path: string): boolean {
  return SECRET_FOLDER.test(`${toPosix(path)}/`)
}
