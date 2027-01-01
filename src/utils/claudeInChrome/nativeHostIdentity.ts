export const CCZ_NATIVE_HOST_NAME = 'agency.zanii.ccz_browser_extension'
export const CLAUDE_NATIVE_HOST_NAME =
  'com.anthropic.claude_code_browser_extension'

const CCZ_EXTENSION_ORIGIN =
  'chrome-extension://nbeaolfmjgaomjlgfhjlngpajaofifkd/'
const CLAUDE_EXTENSION_ORIGIN =
  'chrome-extension://fcoeoabgfenejglbffodgkkbkcdhcgfn/'
const CLAUDE_EXTENSION_CHOICE = 'claude'

export type NativeHostRegistration = {
  name: string
  description: string
  allowedOrigins: string[]
  windowsFolder: string
}

export type NativeHostManifest = {
  name: string
  description: string
  path: string
  type: 'stdio'
  allowed_origins: string[]
}

const CCZ_HOST: NativeHostRegistration = {
  name: CCZ_NATIVE_HOST_NAME,
  description: 'ccz Browser Extension Native Host',
  allowedOrigins: [CCZ_EXTENSION_ORIGIN],
  windowsFolder: 'Claude Code Zanii',
}

const CLAUDE_HOST: NativeHostRegistration = {
  name: CLAUDE_NATIVE_HOST_NAME,
  description: 'Claude Code Browser Extension Native Host',
  allowedOrigins: [CLAUDE_EXTENSION_ORIGIN],
  windowsFolder: 'Claude Code',
}

export function wantsClaudeExtension(
  choice: string | undefined = process.env.CCZ_BROWSER_EXTENSION,
): boolean {
  return choice === CLAUDE_EXTENSION_CHOICE
}

export function nativeHostsToRegister(
  choice: string | undefined = process.env.CCZ_BROWSER_EXTENSION,
): NativeHostRegistration[] {
  return wantsClaudeExtension(choice) ? [CCZ_HOST, CLAUDE_HOST] : [CCZ_HOST]
}

export function buildNativeHostManifest(
  registration: NativeHostRegistration,
  binaryPath: string,
): NativeHostManifest {
  return {
    name: registration.name,
    description: registration.description,
    path: binaryPath,
    type: 'stdio',
    allowed_origins: registration.allowedOrigins,
  }
}
