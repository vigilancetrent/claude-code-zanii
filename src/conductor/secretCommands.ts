import { basename } from 'path'
import { isSecretFolder, isSecretPath, toPosix } from './secretPaths.js'
import { readShellWords, type ShellKind } from './shellWords.js'

const MAX_NESTED_SHELLS = 5
const NAME_ONLY_COMMANDS = new Set([
  '[',
  'basename',
  'chmod',
  'chown',
  'dirname',
  'echo',
  'get-childitem',
  'gci',
  'dir',
  'ls',
  'mkdir',
  'new-item',
  'printf',
  'pwd',
  'realpath',
  'remove-item',
  'rm',
  'rmdir',
  'stat',
  'test',
  'test-path',
  'touch',
  'which',
  'write-host',
  'write-output',
])
const FOLDER_COMMANDS = new Set([
  'cat',
  'cd',
  'copy',
  'copy-item',
  'cp',
  'find',
  'grep',
  'move',
  'move-item',
  'mv',
  'pushd',
  'rg',
  'rsync',
  'scp',
  'set-location',
  'tar',
  'zip',
  'compress-archive',
])
const PATTERN_FIRST_COMMANDS = new Set([
  'awk',
  'egrep',
  'fgrep',
  'gawk',
  'grep',
  'rg',
  'sed',
  'select-string',
  'sls',
])
const PATTERN_OPTIONS =
  /^(?:-[a-zA-Z]*[ef]|--(?:regexp|file|expression)(?:=.*)?|-pattern)$/i
const SHELLS: Record<string, ShellKind> = {
  bash: 'bash',
  cmd: 'powershell',
  dash: 'bash',
  eval: 'bash',
  'invoke-expression': 'powershell',
  iex: 'powershell',
  ksh: 'bash',
  powershell: 'powershell',
  pwsh: 'powershell',
  sh: 'bash',
  zsh: 'bash',
}
const INTERPRETERS =
  /^(?:awk|bun|deno|gawk|node|perl|php|py|python[\d.]*|ruby)$/
const TEXT_OPTIONS = new Set([
  '--body',
  '--description',
  '--message',
  '--notes',
  '--title',
])
const PATH_OPTIONS = /^-(?:literal)?path$/i
const WEB_ADDRESS = /\bhttps?:\/\//i
const EMBEDDED_POWERSHELL = /\$\(([^()]*)\)/g
const COMMANDS_THAT_READ_LISTED_FILES = new Set(['parallel', 'xargs'])
const GIT_COMMANDS_THAT_SHOW_FILES = new Set([
  'archive',
  'blame',
  'cat-file',
  'diff',
  'grep',
  'hash-object',
  'show',
])
const GIT_OPTIONS_WITH_VALUE = new Set(['-C', '-c'])
const FIND_ACTIONS = /^-(?:exec|execdir|ok|okdir|fprint)/

function commandName(word: string): string {
  return basename(toPosix(word))
    .toLowerCase()
    .replace(/\.exe$/, '')
}

function gitSubcommand(args: string[]): string {
  const position = args.findIndex(
    (arg, index) =>
      !arg.startsWith('-') &&
      !GIT_OPTIONS_WITH_VALUE.has(args[index - 1] ?? ''),
  )
  return args[position] ?? ''
}

function withoutPattern(args: string[]): string[] {
  if (args.some(arg => PATTERN_OPTIONS.test(arg))) return args
  const position = args.findIndex(
    (arg, index) =>
      !arg.startsWith('-') && !PATH_OPTIONS.test(args[index - 1] ?? ''),
  )
  return args.filter((_, index) => index !== position)
}

function touchesContents(name: string, args: string[]): boolean {
  if (name === 'git') {
    return GIT_COMMANDS_THAT_SHOW_FILES.has(gitSubcommand(args))
  }
  if (name === 'find') return args.some(arg => FIND_ACTIONS.test(arg))
  return !NAME_ONLY_COMMANDS.has(name)
}

function secretPathIn(word: string, acceptsFolder: boolean): string | null {
  if (WEB_ADDRESS.test(word)) return null
  const isSecret = (path: string) =>
    isSecretPath(path) || (acceptsFolder && isSecretFolder(path))
  const beforeValue = word.split(/[=@,]/)[0] ?? ''
  if (!word.startsWith('-') && isSecret(beforeValue)) return word
  return (
    word
      .split(/[=@:,]/)
      .slice(1)
      .find(isSecret) ?? null
  )
}

function pathsInProgram(program: string): string[] {
  return program.split(/[^\w./\\~-]+/).filter(isSecretPath)
}

function directPaths(name: string, args: string[]): string[] {
  const holdsPrograms = Object.hasOwn(SHELLS, name) || INTERPRETERS.test(name)
  const candidates = PATTERN_FIRST_COMMANDS.has(name)
    ? withoutPattern(args)
    : args
  return candidates
    .filter((arg, index) => {
      if (TEXT_OPTIONS.has(candidates[index - 1] ?? '')) return false
      return !holdsPrograms || !/\s/.test(arg)
    })
    .map(arg => secretPathIn(arg, FOLDER_COMMANDS.has(name)))
    .filter(path => path !== null)
}

function pathsInNestedShell(
  name: string,
  args: string[],
  depth: number,
): string[] {
  const shell = Object.hasOwn(SHELLS, name) ? SHELLS[name] : undefined
  if (!shell) return []
  return args
    .filter(arg => /\s/.test(arg))
    .flatMap(script => findPaths(script, shell, depth + 1))
}

function pathsInCommand(
  words: string[],
  namesAreRead: boolean,
  depth: number,
): string[] {
  const [first, ...args] = words
  if (first === undefined) return []
  const name = commandName(first)
  const found = [first].filter(isSecretPath)
  found.push(...pathsInNestedShell(name, args, depth))
  if (!namesAreRead && !touchesContents(name, args)) return found
  found.push(...directPaths(name, args))
  if (INTERPRETERS.test(name)) {
    found.push(
      ...args.filter(arg => /[\s('"]/.test(arg)).flatMap(pathsInProgram),
    )
  }
  return found
}

function embeddedScripts(command: string, shell: ShellKind): string[] {
  if (shell !== 'powershell') return []
  return [...command.matchAll(EMBEDDED_POWERSHELL)].map(match => match[1] ?? '')
}

function findPaths(command: string, shell: ShellKind, depth: number): string[] {
  if (depth > MAX_NESTED_SHELLS) return []
  const words = readShellWords(command, shell)
  const namesAreRead = words.commands.some(([first]) =>
    COMMANDS_THAT_READ_LISTED_FILES.has(commandName(first ?? '')),
  )
  const plainWords = [...words.redirectTargets, ...words.assignedValues]
  return [
    ...words.commands.flatMap(command =>
      pathsInCommand(command, namesAreRead, depth),
    ),
    ...plainWords.filter(isSecretPath),
    ...embeddedScripts(command, shell).flatMap(script =>
      findPaths(script, shell, depth + 1),
    ),
  ]
}

export function secretPathsInCommand(
  command: string,
  shell: ShellKind,
): string[] {
  return [...new Set(findPaths(command, shell, 0))]
}
