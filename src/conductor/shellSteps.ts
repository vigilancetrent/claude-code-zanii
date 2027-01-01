export type StepStatus = 'passed' | 'failed' | 'unknown'
export type ShellStep = { text: string; status: StepStatus }

type Joiner = '&&' | '||' | ';' | '&' | null
type Pipeline = { commands: string[]; joinedBy: Joiner; followedBy: Joiner }

const HEREDOC_BODY =
  /(<<-?\s*(['"]?)([A-Za-z_]\w*)\2[^\n]*)\n[\s\S]*?\n[ \t]*\3(?=\n|$)/g
const JOINERS = ['&&', '||', ';', '\n'] as const
const STOPS_ON_ERROR = /^set\s+-\w*e/
const FAILS_ON_ANY_PIPE_PART = /^set\s.*\bpipefail\b/
const NEVER_FAILS = /^(?:echo|printf|true|cd|date)\b/
const EXITS_WITH_FAILURE = /^(?:exit\s+[1-9]|false\b)/

type Token = { kind: 'text' | 'pipe' | 'joiner'; text: string; joiner: Joiner }

function joinerAt(command: string, index: number): string | null {
  const found = JOINERS.find(joiner => command.startsWith(joiner, index))
  if (found) return found
  if (command[index] !== '&') return null
  const isRedirection =
    command[index - 1] === '>' ||
    command[index - 1] === '<' ||
    command[index - 1] === '|' ||
    command[index + 1] === '>'
  return isRedirection ? null : '&'
}

function toTokens(command: string): Token[] {
  const tokens: Token[] = []
  let text = ''
  let quote = ''
  let depth = 0
  const flush = () => {
    tokens.push({ kind: 'text', text: text.trim(), joiner: null })
    text = ''
  }
  for (let index = 0; index < command.length; index += 1) {
    const character = command[index]!
    if (character === '\\' && quote !== "'") {
      text += command.slice(index, index + 2)
      index += 1
      continue
    }
    if (quote) {
      if (character === quote) quote = ''
      text += character
      continue
    }
    if (character === '"' || character === "'" || character === '`') {
      quote = character
      text += character
      continue
    }
    if (character === '(') depth += 1
    if (character === ')') depth = Math.max(0, depth - 1)
    const joiner = depth === 0 ? joinerAt(command, index) : null
    if (joiner) {
      flush()
      const normalized = joiner === '\n' ? ';' : (joiner as Joiner)
      tokens.push({ kind: 'joiner', text: joiner, joiner: normalized })
      index += joiner.length - 1
      continue
    }
    if (depth === 0 && character === '|') {
      flush()
      tokens.push({ kind: 'pipe', text: '|', joiner: null })
      if (command[index + 1] === '&') index += 1
      continue
    }
    text += character
  }
  flush()
  return tokens
}

function toPipelines(command: string): Pipeline[] {
  const pipelines: Pipeline[] = []
  let commands: string[] = []
  let joinedBy: Joiner = null
  const finish = (followedBy: Joiner) => {
    if (commands.length === 0) return
    pipelines.push({ commands, joinedBy, followedBy })
    commands = []
    joinedBy = followedBy
  }
  const withoutBodies = command
    .replace(/\r\n/g, '\n')
    .replace(HEREDOC_BODY, '$1')
  for (const token of toTokens(withoutBodies)) {
    if (token.kind === 'joiner') finish(token.joiner)
    const isComment = token.text.startsWith('#')
    if (token.kind === 'text' && token.text && !isComment) {
      commands.push(token.text)
    }
  }
  finish(null)
  return pipelines
}

function statusesAfterSuccess(
  pipelines: Pipeline[],
  stopsOnError: boolean,
): StepStatus[] {
  const statuses: StepStatus[] = pipelines.map(() => 'unknown')
  for (let index = pipelines.length - 1; index >= 0; index -= 1) {
    const { joinedBy, followedBy, commands } = pipelines[index]!
    if (followedBy === '&') return statuses
    if (joinedBy === '||') {
      if (!EXITS_WITH_FAILURE.test(commands[0]!)) return statuses
      continue
    }
    statuses[index] = 'passed'
    const provesEarlier = joinedBy === '&&' || (joinedBy && stopsOnError)
    if (!provesEarlier) return statuses
  }
  return statuses
}

function statusesAfterFailure(pipelines: Pipeline[]): StepStatus[] {
  const statuses: StepStatus[] = pipelines.map(() => 'unknown')
  let laterCannotFail = true
  for (let index = pipelines.length - 1; index >= 0; index -= 1) {
    const { joinedBy, followedBy, commands } = pipelines[index]!
    if (followedBy === '&') return statuses
    const isLast = index === pipelines.length - 1
    const failedToo = followedBy === '||' || laterCannotFail
    if (!isLast && !failedToo) return statuses
    statuses[index] = 'failed'
    laterCannotFail &&= commands.every(command => NEVER_FAILS.test(command))
    if (joinedBy !== '&&' && joinedBy !== '||') return statuses
  }
  return statuses
}

export function readShellSteps(
  command: string,
  succeeded: boolean,
): ShellStep[] {
  const pipelines = toPipelines(command)
  const firstCommands = pipelines.map(pipeline => pipeline.commands[0]!)
  const stopsOnError = firstCommands.some(text => STOPS_ON_ERROR.test(text))
  const failsOnAnyPart = firstCommands.some(text =>
    FAILS_ON_ANY_PIPE_PART.test(text),
  )
  const statuses = succeeded
    ? statusesAfterSuccess(pipelines, stopsOnError)
    : statusesAfterFailure(pipelines)
  return pipelines.flatMap(({ commands }, index) =>
    commands.map((text, position) => {
      const decides = failsOnAnyPart || position === commands.length - 1
      return { text, status: decides ? statuses[index]! : 'unknown' }
    }),
  )
}
