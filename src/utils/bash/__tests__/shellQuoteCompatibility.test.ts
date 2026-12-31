import { describe, expect, mock, test } from 'bun:test'
import { debugMock } from '../../../../tests/mocks/debug'
import { logMock } from '../../../../tests/mocks/log'

mock.module('src/utils/log.ts', logMock)
mock.module('src/utils/debug.ts', debugMock)

const { quote, tryParseShellCommand } = await import('../shellQuote.js')

function operatorsOf(command: string): string[] {
  const result = tryParseShellCommand(command)
  if (!result.success) throw new Error(result.error)
  return result.tokens.flatMap(token =>
    typeof token !== 'string' && 'op' in token ? [token.op] : [],
  )
}

describe('operators the permission checks rely on', () => {
  const expected: Array<[string, string[]]> = [
    ['ls >| out', ['>', '|']],
    ['ls &> out', ['&', '>']],
    ['ls &>> out', ['&', '>>']],
    ['tee >(rm x)', ['>', '(', ')']],
    ['exec 3<>f', ['<', '>']],
    ['cat <<EOF', ['<', '<']],
    ['cat <<-EOF', ['<', '<']],
    ['a ;& b', [';', '&']],
    ['a ;;& b', [';;', '&']],
    ['a > b', ['>']],
    ['a && b || c | d ; e', ['&&', '||', '|', ';']],
  ]
  for (const [command, operators] of expected) {
    test(command, () => expect(operatorsOf(command)).toEqual(operators))
  }
})

describe('quote', () => {
  test('leaves a home folder path usable', () => {
    expect(quote(['ls', '~/projects'])).toBe('ls ~/projects')
  })

  test('keeps a literal backslash before a tilde', () => {
    expect(quote(['a\\~'])).not.toBe('a~')
  })

  test('keeps dangerous characters escaped', () => {
    expect(quote(['$(x)'])).toBe('\\$\\(x\\)')
    expect(quote(['a;rm x'])).not.toContain(' x;')
  })
})
