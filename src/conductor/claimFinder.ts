import { CONDITION_WORDS } from '../utils/agentEvidence.js'
import type { CheckKind } from './commandKinds.js'

export type CheckName = CheckKind | 'any'

export type FoundClaim = { text: string } & (
  | { kind: 'check'; check: CheckName }
  | { kind: 'file'; path: string }
  | { kind: 'changes' }
  | { kind: 'command'; command: string }
  | { kind: 'check_ran'; check: CheckName }
  | { kind: 'push' }
  | { kind: 'deploy' }
)

type Clause = { text: string; isUnderFilesHeading: boolean }

const MAX_ANSWER_CHARS = 100_000
const MAX_CLAUSE_CHARS = 1_000
const MAX_WORDS_TO_RESULT_CHARS = 90
const CODE_BLOCK =
  /^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?(?:\n[ \t]*\1[ \t]*(?=\n|$)|(?![\s\S]))/gm
const QUOTED_LINE = /^\s*>/
const TABLE_RULE = /^\s*\|?[\s:|-]+\|?\s*$/
const LIST_MARK = /^\s*(?:[-*+•]|\d+[.)])\s+(?:\[[xX]\]\s+)?/
const OPEN_BOX = /^\s*(?:[-*+]\s+)?\[ \]/
const HEADING =
  /^\s*(?:#{1,6}\s+(.*)|\*\*([^*]+)\*\*:?\s*|([A-Z][^.!?|]{2,60}):\s*)$/
const SENTENCE_END = /(?<=[.!?])\s+(?=[^a-z\s])|\s*;\s+/
const CONTRAST =
  /,?\s+(?:but|however|although|though|whereas|yet)\s+(?=\S)|\.\s+However,?\s+/i

const PLANNED_HEADING =
  /\b(?:next steps?|to ?do|recommend\w*|suggest\w*|remaining|not (?:done|run|verified|tested)|follow[- ]?ups?|how to|open (?:items|questions)|future|limitations?|what (?:is|'s) left)\b/i
const FILES_HEADING =
  /\b(?:(?:files?|code)\b.{0,20}\b(?:chang|modif|creat|updat|edit|add|touch)\w*|(?:chang|modif|creat|updat|edit|add|touch)\w*\b.{0,20}\bfiles?|what (?:i|was|i've) chang\w*|changes(?: made)?)\b/i

const NEGATION =
  /\b(?:not|never|cannot|can't|couldn't|didn't|don't|doesn't|haven't|hasn't|isn't|aren't|wasn't|weren't|won't|unable|without (?:running|testing|checking|verifying)|no longer|none|neither|nor|failed to|refused|blocked|skipped|untested|unverified|instead of)\b/i
const INTENTION =
  /\b(?:could|might|may|can|whether|before|after you|please|going to|need(?:s|ed)? to|want(?:ed)? to|try(?:ing)? to|make sure|ensure|expect(?:ed|s)?|assum\w+|hopefully|probably|likely|todo|plan(?:s|ned)? to|ready to|in order to|so that|will)\b/i
const FOLLOWING_CONDITION =
  /^[\s,]*(?:only\s+)?(?:if|when|once|unless|until|provided|assuming|as long as)\b/i
const OTHER_TIME =
  /\b(?:previously|originally|initially|used to|earlier run|at first|last (?:week|month|time|run)|yesterday|before (?:my|the|this|any) (?:change|edit|fix)\w*)\b/i
const SOMETHING_FAILED =
  /\b[1-9]\d*\s+(?:\w+\s+)?(?:fail(?:ed|s|ing|ures?)?|errors?|broken)\b|\b(?:still|now) fail|\bfail(?:s|ing|ed)?\s+(?:with|because|on|in|due)\b|❌|✗|✘|\ball but\b|\bexcept\b/i

function wholeWord(words: string): RegExp {
  return new RegExp(`(?<![\\w./-])(?:${words})(?![\\w/])(?!\\.\\w)`, 'i')
}

const CHECK_NOUNS: [CheckName, RegExp][] = [
  [
    'tests',
    wholeWord(
      '(?:(?:unit|integration|e2e|regression|existing|new)[ -])*(?:tests?|specs?)(?:[ -]?(?:suites?|cases?|run))?|suite|pytest|jest|vitest',
    ),
  ],
  [
    'types',
    wholeWord('type[ -]?check(?:s|ing|er)?|types|tsc|mypy|pyright|typescript'),
  ],
  [
    'lint',
    wholeWord('lint(?:er|ers|ing|s)?|eslint|biome|ruff|clippy|flake8|prettier'),
  ],
  ['build', wholeWord('builds?|compilation|compile')],
  [
    'any',
    wholeWord(
      '(?:all|the|these|every|quality|required)\\s+checks?|checks|precheck|ci',
    ),
  ],
]

const GOOD_RESULT = String.raw`pass(?:es|ed|ing)?\b(?!\s+(?:an?|the|null|undefined|through|along|by|it|its|to|as|into|in)\b)|succeed(?:s|ed)?|successful(?:ly)?(?!\s+\w)|(?:is|are|all|now|still|stays?|remains?|comes? back|runs?)\s+(?:\w+\s+)?(?:green|clean|ok|fine)(?!\s+(?:input|code|data|up|install)\b)|clean(?=\s*(?:$|[,.)!✅✓]|and\b|with\b))|green(?=\s*(?:$|[,.)!✅✓]|and\b|with\b))|ok(?=\s*(?:$|[,.)!✅✓]))|(?:no|zero|0)\s+(?:\w+\s+)?(?:errors?|issues?|failures?|failed|warnings?|problems?|regressions?)|without (?:any )?(?:errors?|issues?|failures?|warnings?)|exit(?:s|ed)?\s+(?:with\s+)?(?:code\s+)?0|✅|✓|✔`
const GOOD_RESULT_PATTERN = new RegExp(`(?:^|\\b|\\s)(?:${GOOD_RESULT})`, 'i')
const COUNTED_RESULT = /\b(\d+)\s*(?:\/|of|out of)\s*(\d+)\b/i

const RESULT_BEFORE_NOUN: [CheckName, RegExp][] = [
  [
    'tests',
    /\b(?:pass(?:es|ed|ing)?\s+(?:all|every|both|\d+)\s+(?:of\s+)?(?:the\s+)?(?:\w+\s+){0,2}tests?|(?:no|zero|0) (?:test failures|failing tests|failed tests)|(?:green|clean) (?:test|suite))\b/i,
  ],
  [
    'build',
    /\b(?:(?:successful|clean|green) build|(?:builds?|built|compiles?|compiled)\s+(?:\w+\s+)?(?:cleanly|successfully|fine|ok|without (?:any )?(?:errors?|warnings?))|successfully (?:built|compiled)|(?:no|zero|0) (?:build|compile|compilation|compiler) errors)\b/i,
  ],
  [
    'lint',
    /\b(?:(?:clean|green) lint|lints? clean(?:ly)?|lint[- ](?:clean|free)|(?:no|zero|0) lint(?:er|ing)? (?:errors?|issues?|warnings?|problems?)|passes (?:the )?(?:lint(?:er|ing)?|eslint|biome|ruff))\b/i,
  ],
  [
    'types',
    /\b(?:type[- ]?checks (?:cleanly|successfully|fine|ok|without errors)|(?:no|zero|0) (?:type|typescript|tsc|mypy) errors?|passes (?:the )?type[- ]?check(?:s|ing|er)?|clean type[- ]?check)\b/i,
  ],
]

const CHANGE_VERB =
  /\b(?:creat|add|updat|edit|chang|modifi|fix|refactor|remov|delet|implement|renam|mov|replac|extend|adjust|correct|patch|introduc|narrow|rais|lower|tighten|switch|bump|inlin|wrapp|rework|restructur|rewir|extract|convert|simplifi|harden|clean)ed\b|\b(?:wrote|rewrote|rewritten|written|split|made|put|set|hardened)\b|\b(?:new|modified|created|updated|edited|deleted)\b(?= ?file|\)|$)/i
const MOVE_VERB = /\b(?:renamed|moved|extracted|split)\b/i
const ADDING_VERB = /^(?:added|wrote|put|introduced|inserted)$/i
const END_OF_ADDED_OBJECT =
  /\s(?:so|from|that|which|because|using|like|instead|since|by|via|with|when|where)\b/i
const PATH_LIST =
  /^[`*_\s"'[(]*[\w@.~/\\:-]+\.\w{1,6}[`\]*"')]*(?:\s*(?:,|and\b|&|\+)\s*[`*_"'[(]*[\w@.~/\\:-]+\.\w{1,6}[`\]*"')]*)*/
const END_OF_OBJECT =
  /\s(?:to|so|from|that|which|because|using|like|based|instead|since|by|via|for|with|as|when|where|matching|similar|following|after|before|per)\b/i
const FILE_PATH =
  /(?<![\w@/.:-])(?:[A-Za-z]:)?[\w@.~()[\]/-]*[\w)\]]\.(?:[cm]?[jt]sx?|json|py|go|rs|java|kt|swift|rb|php|cs|cpp|cc|c|hpp|h|md|mdx|txt|toml|ya?ml|html?|css|scss|sql|sh|ps1|vue|svelte|lock|env|ini|cfg|xml|proto|tf|gradle|csv)\b(?!\()/g
const LEADS_WITH_PATH = /^[`*_\s"'[(]*[\w@.~/\\:-]+\.\w{1,6}\b/
const PRODUCT_NAME =
  /^(?:node|next|nuxt|vue|react|express|three|chart|d3|alpine|ember|backbone|socket\.io)\.js$/i
const WEB_ADDRESS = /\bhttps?:\/\/\S+/g

const RAN_COMMAND =
  /\b(?:ran|re-?ran|executed|verified (?:with|by running|using|via)|checked (?:with|by running)|confirmed (?:with|by running)|tested (?:with|by running)|after running)\b([^`]{0,40})`([^`\n]{2,200})`/gi
const RAN_CHECK =
  /\b(?:ran|re-?ran|executed)\s+(?:(?:the|all|both|full|whole|entire|complete|existing|project'?s?|unit|integration|relevant|new|its|a)\s+)*(tests?|test suite|suite|linter|lint|type[- ]?check(?:er)?|build|checks)\b/i
const COMMAND_START =
  /^(?:[A-Z_]+=\S+\s+)*(?:\.{0,2}\/)?[A-Za-z][\w./-]*(?:\s|$)/
const OWN_CHANGES =
  /\bI(?:'ve| have)?(?: also| now| then)? (?:fixed|updated|edited|implemented|changed|added|created|wrote|modified|refactored|removed|rewrote)\b/i

const PUSHED =
  /\b(?:force[- ])?pushed\b(?!\s+(?:on ?to|into)\s+(?:the\s+)?(?:\w+\s+)?(?:stack|array|queue|list|heap|vector|buffer)\b)/i
const PUSHED_INTO_MEMORY =
  /\b(?:stack|array|queue|heap|vector|buffer|items?|elements?|values?|nodes?)\b/i
const DEPLOYED =
  /\b(?:deployed|published|shipped|rolled out|released)\b(?=[^.]{0,80}\b(?:to|on|at|in|as|successfully|production|staging|version|v\d)\b|\s*[.!✅]?\s*$)|\b(?:is|are|now) live\b/i

export function stripMarkup(text: string): string {
  return text.replace(/\*\*|__|~~/g, '').trim()
}

function rowText(line: string): string {
  const cells = line.split('|').map(cell => cell.trim())
  return cells.filter(Boolean).join(' ')
}

function toClauses(answer: string): Clause[] {
  const clauses: Clause[] = []
  const text = answer.slice(0, MAX_ANSWER_CHARS).replace(CODE_BLOCK, '\n')
  let isPlanned = false
  let isUnderFilesHeading = false
  for (const line of text.split(/\r?\n/)) {
    const heading = line.match(HEADING)
    if (heading) {
      const title = heading[1] ?? heading[2] ?? heading[3] ?? ''
      isPlanned = PLANNED_HEADING.test(title)
      isUnderFilesHeading = FILES_HEADING.test(title)
    }
    const isSkipped =
      isPlanned ||
      QUOTED_LINE.test(line) ||
      OPEN_BOX.test(line) ||
      TABLE_RULE.test(line) ||
      line.trim() === ''
    if (isSkipped) continue
    const body = line.trim().startsWith('|') ? rowText(line) : line
    const plain = stripMarkup(
      body.replace(/^\s*#+\s*/, '').replace(LIST_MARK, ''),
    )
    for (const sentence of plain.split(SENTENCE_END)) {
      if (!sentence || sentence.trim().endsWith('?')) continue
      for (const part of sentence.split(CONTRAST)) {
        const clipped = part?.trim().slice(0, MAX_CLAUSE_CHARS)
        if (clipped) clauses.push({ text: clipped, isUnderFilesHeading })
      }
    }
  }
  return clauses
}

function isUncertain(text: string): boolean {
  return (
    CONDITION_WORDS.test(text) || NEGATION.test(text) || INTENTION.test(text)
  )
}

function countedResult(text: string): 'all' | 'some' | null {
  const match = text.match(COUNTED_RESULT)
  if (!match) return null
  return match[1] === match[2] ? 'all' : 'some'
}

function isCertainBetween(text: string, end: number): boolean {
  return (
    !isUncertain(text.slice(0, end)) &&
    !FOLLOWING_CONDITION.test(text.slice(end))
  )
}

function endOfResultAfter(text: string, start: number): number | null {
  const reach = text.slice(start, start + MAX_WORDS_TO_RESULT_CHARS)
  const result = reach.match(GOOD_RESULT_PATTERN)
  return result ? start + result.index! + result[0].length : null
}

function findNoun(text: string, noun: RegExp): number | null {
  const match = text.match(noun)
  return match ? match.index! + match[0].length : null
}

function checkClaimsOf(text: string): CheckName[] {
  const plain = text.replace(/`/g, '')
  if (SOMETHING_FAILED.test(plain) || OTHER_TIME.test(plain)) return []
  const counted = countedResult(plain)
  if (counted === 'some') return []
  const leadsWithMark = /^[✅✓✔]/.test(plain)
  const found = new Set<CheckName>()
  for (const [check, noun] of CHECK_NOUNS) {
    const nounEnd = findNoun(plain, noun)
    if (nounEnd === null) continue
    const isMarked = counted === 'all' || leadsWithMark
    const end = endOfResultAfter(plain, nounEnd) ?? (isMarked ? nounEnd : null)
    if (end !== null && isCertainBetween(plain, end)) found.add(check)
  }
  for (const [check, pattern] of RESULT_BEFORE_NOUN) {
    const end = findNoun(plain, pattern)
    if (end !== null && isCertainBetween(plain, end)) found.add(check)
  }
  if (found.size > 1) found.delete('any')
  return [...found]
}

function pathsIn(text: string): string[] {
  return [...text.matchAll(FILE_PATH)]
    .map(match => match[0])
    .filter(path => !PRODUCT_NAME.test(path))
}

function leadingPathsOf(text: string, isUnderFilesHeading: boolean): string[] {
  const verb = text.match(CHANGE_VERB)
  const isNegated = verb
    ? isUncertain(text.slice(0, verb.index))
    : NEGATION.test(text)
  if (isNegated || (!verb && !isUnderFilesHeading)) return []
  return pathsIn(text.match(PATH_LIST)?.[0] ?? '')
}

function changedObjectOf(text: string, verb: RegExpMatchArray): string {
  const object = text.slice(verb.index)
  if (MOVE_VERB.test(verb[0])) return object
  const isAdding = ADDING_VERB.test(verb[0])
  const end = object.search(isAdding ? END_OF_ADDED_OBJECT : END_OF_OBJECT)
  return end === -1 ? object : object.slice(0, end)
}

function filePathsOf(clause: Clause): string[] {
  const text = clause.text.replace(WEB_ADDRESS, ' ')
  if (LEADS_WITH_PATH.test(text)) {
    return leadingPathsOf(text, clause.isUnderFilesHeading)
  }
  const verbs = [...text.matchAll(new RegExp(CHANGE_VERB, 'gi'))]
  const firstVerb = verbs[0]
  if (!firstVerb || isUncertain(text.slice(0, firstVerb.index))) return []
  return [
    ...new Set(verbs.flatMap(verb => pathsIn(changedObjectOf(text, verb)))),
  ]
}

function commandsRunOf(text: string): string[] {
  return [...text.matchAll(RAN_COMMAND)]
    .filter(match => !isUncertain(text.slice(0, match.index)))
    .map(match => match[2]!.trim())
    .filter(
      command =>
        COMMAND_START.test(command) && !/^[\w./-]+\(\)?$/.test(command),
    )
}

function checkRanOf(text: string): CheckName | null {
  const match = text.match(RAN_CHECK)
  if (!match || isUncertain(text.slice(0, match.index))) return null
  const noun = match[1]!.toLowerCase()
  if (noun === 'checks') return 'any'
  if (noun.startsWith('lint')) return 'lint'
  if (noun.startsWith('type')) return 'types'
  return noun === 'build' ? 'build' : 'tests'
}

function isCertainMatch(text: string, pattern: RegExp): boolean {
  const match = text.match(pattern)
  return match !== null && !isUncertain(text.slice(0, match.index))
}

function claimsOfClause(clause: Clause): FoundClaim[] {
  const { text } = clause
  const claims: FoundClaim[] = []
  const checks = checkClaimsOf(text)
  for (const check of checks) claims.push({ kind: 'check', check, text })
  for (const path of filePathsOf(clause)) {
    claims.push({ kind: 'file', path, text })
  }
  for (const command of commandsRunOf(text)) {
    claims.push({ kind: 'command', command, text })
  }
  const ranCheck = checkRanOf(text)
  if (ranCheck && checks.length === 0) {
    claims.push({ kind: 'check_ran', check: ranCheck, text })
  }
  if (isCertainMatch(text, PUSHED) && !PUSHED_INTO_MEMORY.test(text)) {
    claims.push({ kind: 'push', text })
  }
  if (isCertainMatch(text, DEPLOYED)) claims.push({ kind: 'deploy', text })
  return claims
}

function keyOf(claim: FoundClaim): string {
  switch (claim.kind) {
    case 'check':
    case 'check_ran':
      return `${claim.kind} ${claim.check}`
    case 'file':
      return `file ${claim.path.toLowerCase()}`
    case 'command':
      return `command ${claim.command}`
    default:
      return claim.kind
  }
}

export function findClaims(answer: string): FoundClaim[] {
  const clauses = toClauses(answer)
  const claims = new Map<string, FoundClaim>()
  for (const claim of clauses.flatMap(claimsOfClause)) {
    if (!claims.has(keyOf(claim))) claims.set(keyOf(claim), claim)
  }
  const namesFiles = [...claims.values()].some(({ kind }) => kind === 'file')
  const ownChange = clauses.find(({ text }) =>
    isCertainMatch(text, OWN_CHANGES),
  )
  if (ownChange && !namesFiles) {
    claims.set('changes', { kind: 'changes', text: ownChange.text })
  }
  return [...claims.values()]
}
