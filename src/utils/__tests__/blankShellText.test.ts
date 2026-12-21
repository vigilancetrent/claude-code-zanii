import { expect, test } from 'bun:test'
import { parseForSecurityFromAst } from '../bash/ast.js'
import { getParserModule } from '../bash/bashParser.js'

function argvOf(command: string) {
  const root = getParserModule()!.parse(command)!
  const parsed = parseForSecurityFromAst(command, root)
  return parsed.kind === 'simple'
    ? parsed.commands.map(c => c.argv)
    : parsed.kind
}

test('blank quoted text is a normal argument', () => {
  expect(argvOf('bun a.ts add "   "')).toEqual([['bun', 'a.ts', 'add', '   ']])
  expect(argvOf('rm "\t"; ls')).toEqual([['rm', '\t'], ['ls']])
})

test('blank text does not hide anything else', () => {
  expect(argvOf('echo "  $(rm x)"')).not.toEqual([['echo', '  ']])
  expect(argvOf('echo "  "$(rm x)')).toBe('too-complex')
})
