import { describe, expect, test } from 'bun:test'
import { findCloseMatch, missingTextHint } from '../closestText.js'

const FILE =
  'function a() {  \n  return “x”\n}\n\nfunction b() {\n  return 2\n}\n'

describe('findCloseMatch', () => {
  test('ignores spaces at line ends and curly quotes', () => {
    expect(findCloseMatch(FILE, 'function a() {\n  return “x”')).toBe(
      'function a() {  \n  return “x”',
    )
    expect(findCloseMatch(FILE, 'return "x"')).toBe('return “x”')
  })

  test('does not ignore indentation', () => {
    expect(findCloseMatch(FILE, 'function b() {\nreturn 2\n}')).toBeNull()
  })

  test('two possible places are not guessed between', () => {
    expect(findCloseMatch('a  \nx\na \n', 'a\n')).toBeNull()
  })
})

describe('missingTextHint', () => {
  test('shows the closest lines with their numbers', () => {
    const hint = missingTextHint(FILE, 'function b() {\nreturn 2\n}', 'x')
    expect(hint).toContain('5\tfunction b() {')
    expect(hint).toContain('6\t  return 2')
  })

  test('says when the edit is already there or nothing is close', () => {
    expect(
      missingTextHint(FILE, 'gone', 'function b() {\n  return 2'),
    ).toContain('already be applied')
    expect(missingTextHint(FILE, 'unrelated words', 'y')).toContain(
      'No similar text',
    )
  })
})
