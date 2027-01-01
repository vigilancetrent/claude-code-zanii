const MAX_CLOSEST_NAMES = 8
const MIN_SIMILARITY = 0.4
const MAX_SERVER_TOOL_NAMES = 40
const MAX_DESCRIPTION_CHARS = 400
const MCP_SERVER_OF_TOOL = /^mcp__(.+?)__/
const FOLDED_COUNT_SUFFIX = /\s*\(\d+ tools?\)$/

export type ServerTools = { server: string; names: string[]; total: number }

function wordsOf(text: string): string[] {
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(word => word.length > 1 && word !== 'mcp')
}

function pairsOf(word: string): string[] {
  const pairs: string[] = []
  for (let index = 0; index < word.length - 1; index++)
    pairs.push(word.slice(index, index + 2))
  return pairs
}

export function similarity(left: string, right: string): number {
  if (left === right) return 1
  const leftPairs = pairsOf(left)
  const rightPairs = pairsOf(right)
  if (leftPairs.length === 0 || rightPairs.length === 0) return 0
  const unused = [...rightPairs]
  let shared = 0
  for (const pair of leftPairs) {
    const found = unused.indexOf(pair)
    if (found === -1) continue
    unused.splice(found, 1)
    shared++
  }
  return (2 * shared) / (leftPairs.length + rightPairs.length)
}

function nameScore(wantedWords: string[], name: string): number {
  const nameWords = wordsOf(name)
  const whole = similarity(wantedWords.join(''), nameWords.join(''))
  const perWord = wantedWords.flatMap(wanted =>
    nameWords.map(word => similarity(wanted, word)),
  )
  return Math.max(whole, ...perWord)
}

export function closestToolNames(wanted: string, names: string[]): string[] {
  const wantedWords = wordsOf(wanted)
  if (wantedWords.length === 0) return []
  return names
    .map(name => ({ name, score: nameScore(wantedWords, name) }))
    .filter(candidate => candidate.score >= MIN_SIMILARITY)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_CLOSEST_NAMES)
    .map(candidate => candidate.name)
}

function serverKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(FOLDED_COUNT_SUFFIX, '')
    .replace(/^mcp__/, '')
    .replace(/__\*?$/, '')
    .replace(/[^a-z0-9]+/g, '_')
}

export function findServerTools(
  query: string,
  names: string[],
): ServerTools | undefined {
  const wanted = serverKey(query)
  if (!wanted) return undefined
  const ofServer = names.filter(name => {
    const server = MCP_SERVER_OF_TOOL.exec(name)?.[1]
    return server !== undefined && serverKey(server) === wanted
  })
  if (ofServer.length === 0) return undefined
  return {
    server: MCP_SERVER_OF_TOOL.exec(ofServer[0]!)![1]!,
    names: ofServer.slice(0, MAX_SERVER_TOOL_NAMES),
    total: ofServer.length,
  }
}

export function shortDescription(description: string): string {
  const flat = description.replace(/\s+/g, ' ').trim()
  return flat.length > MAX_DESCRIPTION_CHARS
    ? `${flat.slice(0, MAX_DESCRIPTION_CHARS)}...`
    : flat
}
