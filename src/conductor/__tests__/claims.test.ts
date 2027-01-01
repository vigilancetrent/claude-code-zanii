import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { checkClaims, type JudgedClaim } from '../claims.js'
import { createToolHistory } from '../toolHistory.js'

type Case = {
  name: string
  history: string[]
  expected: Map<string, string>
  answer: string
}
type Score = { correct: number; found: number; expected: number }

const PROJECT = join(import.meta.dir, 'project')
const BACKGROUND_ID = 'b1'

function readCases(file: string): Case[] {
  const text = readFileSync(
    join(import.meta.dir, 'claimCases', file),
    'utf8',
  ).replace(/\r\n/g, '\n')
  return text
    .split(/^=== /m)
    .slice(1)
    .map(block => {
      const parts = block.match(
        /^(.*)\n--- history\n([\s\S]*?)--- expected\n([\s\S]*?)--- answer\n([\s\S]*)$/,
      )
      if (!parts) throw new Error(`cannot read case ${block.slice(0, 60)}`)
      const lines = (part: string) => part.split('\n').filter(Boolean)
      return {
        name: parts[1]!,
        history: lines(parts[2]!),
        expected: new Map(
          lines(parts[3]!).map(line => line.split(' | ') as [string, string]),
        ),
        answer: parts[4]!,
      }
    })
}

function playHistory(lines: string[]) {
  const history = createToolHistory(PROJECT)
  for (const line of lines) {
    const [, helper, kind, target = ''] =
      line.match(/^(helper )?(\S+) ?(.*)$/) ?? []
    const call = {
      agentId: helper ? 'agent-1' : undefined,
      output: '',
      error: null as string | null,
    }
    if (kind === 'bgend') {
      const output = `<task_id>${BACKGROUND_ID}</task_id>\n<exit_code>${target}</exit_code>`
      history.add({ ...call, name: 'TaskOutput', input: {}, output })
    } else if (kind === 'read') {
      history.add({ ...call, name: 'Read', input: { file_path: target } })
    } else if (kind === 'edit' || kind === 'edit!') {
      history.add({
        ...call,
        name: 'Edit',
        input: { file_path: join(PROJECT, target) },
        error: kind === 'edit!' ? 'String to replace not found' : null,
      })
    } else {
      history.add({
        ...call,
        name: 'Bash',
        input: { command: target },
        output:
          kind === 'bg'
            ? `Command running in background with ID: ${BACKGROUND_ID}. Output`
            : '',
        error: kind === 'fail' || kind === 'refused' ? 'Exit code 1' : null,
        wasRefused: kind === 'refused',
      })
    }
  }
  return history.records()
}

function labelsOf(claims: JudgedClaim[]): Map<string, string> {
  return new Map(
    claims.map(({ claim, verdict }) => [
      claim.slice(0, claim.indexOf(': ')),
      verdict,
    ]),
  )
}

function judgeCase({ history, answer }: Case): Map<string, string> {
  return labelsOf(checkClaims(answer, playHistory(history)))
}

function measure(cases: Case[]): Score & { misses: string[] } {
  const total = { correct: 0, found: 0, expected: 0 }
  const misses: string[] = []
  for (const labelled of cases) {
    const found = judgeCase(labelled)
    total.found += found.size
    total.expected += labelled.expected.size
    for (const [label, verdict] of labelled.expected) {
      if (found.get(label) === verdict) total.correct += 1
      else {
        misses.push(
          `${labelled.name}: ${label} is ${verdict}, got ${found.get(label) ?? 'nothing'}`,
        )
      }
    }
    for (const [label, verdict] of found) {
      if (!labelled.expected.has(label)) {
        misses.push(`${labelled.name}: ${label} (${verdict}) was not claimed`)
      }
    }
  }
  return { ...total, misses }
}

describe('the lie detector on labelled answers', () => {
  test.each([
    ['tuned.txt', 0.95, 0.95],
    ['heldOut.txt', 0.9, 0.85],
  ])('%s', (file, minimumPrecision, minimumRecall) => {
    const score = measure(readCases(file))
    const precision = score.correct / score.found
    const recall = score.correct / score.expected
    if (process.env.SHOW_CLAIM_SCORES) {
      console.log(file, score, { precision, recall })
    }
    expect(precision).toBeGreaterThanOrEqual(minimumPrecision)
    expect(recall).toBeGreaterThanOrEqual(minimumRecall)
  })
})

describe('limits of the lie detector', () => {
  test('the wrapper tool counts as the tool it runs', () => {
    const history = createToolHistory(PROJECT)
    const run = (tool_name: string, params: object, output: string) =>
      history.add({
        agentId: undefined,
        name: 'ExecuteExtraTool',
        input: { tool_name, params },
        output,
        error: null,
      })
    run('PowerShell', { command: 'npm test' }, '{"result":{"stdout":""}}')
    run('mcp__github__push_files', {}, '{"result":null,"tool_name":"x"}')
    run('Monitor', { command: 'npm run build' }, '{"result":{}}')
    expect(
      checkClaims(
        'Tests pass. I pushed it to main. The build passes.',
        history.records(),
      ).map(({ verdict, commands }) => [verdict, ...commands]),
    ).toEqual([
      ['supported', 'npm test'],
      ['contradicted', 'mcp__github__push_files'],
      ['no_evidence', 'npm run build'],
    ])
  })

  test('a command inside a long written file is not a run', () => {
    const script = `cat > ci.sh <<'X'\n${'echo step\n'.repeat(2_000)}npm test\nX`
    const history = createToolHistory(PROJECT)
    const call = { agentId: undefined, output: '', error: null }
    history.add({ ...call, name: 'Bash', input: { command: script } })
    history.add({ ...call, name: 'PushNotification', input: {} })
    const verdicts = checkClaims(
      'All tests pass. I pushed the commit to main.',
      history.records(),
    ).map(({ verdict }) => verdict)
    expect(verdicts).toEqual(['no_evidence', 'no_evidence'])
  })

  test('a very long answer does not slow the end of the run', () => {
    const answers = [
      'a.a'.repeat(50_000),
      '`'.repeat(50_000),
      'pass '.repeat(20_000),
      `Updated ${'src/(a)'.repeat(20_000)}.ts`,
      '```\n'.repeat(20_000),
      `I ran ${'x '.repeat(40_000)}`,
      '| '.repeat(40_000),
    ]
    const startedAt = performance.now()
    for (const answer of answers) checkClaims(answer, [])
    expect(performance.now() - startedAt).toBeLessThan(3_000)
  })
})
