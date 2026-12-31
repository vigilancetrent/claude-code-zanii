import type { Reference } from './types'

export const calculatorReference: Reference = {
  files: {
    'src/calc.ts': String.raw`type Token = { type: 'number' | 'name' | 'sign' | 'end'; text: string; at: number }
type Work = () => number

const SIGNS = ['**', '<=', '>=', '==', '!=', '&&', '||', '<', '>', '+', '-', '*', '/', '%', '(', ')', ',', '?', ':']
const FUNCTIONS = new Map<string, (...values: number[]) => number>([
  ['min', Math.min],
  ['max', Math.max],
  ['abs', Math.abs],
  ['floor', Math.floor],
  ['sqrt', Math.sqrt],
])
const MANY_ARGUMENTS = ['min', 'max']
const LEVELS: Record<string, (a: number, b: number) => number>[] = [
  { '==': (a, b) => Number(a === b), '!=': (a, b) => Number(a !== b) },
  { '<': (a, b) => Number(a < b), '<=': (a, b) => Number(a <= b), '>': (a, b) => Number(a > b), '>=': (a, b) => Number(a >= b) },
  { '+': (a, b) => a + b, '-': (a, b) => a - b },
  { '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b },
]

function syntaxError(at: number): never {
  throw new Error('Syntax error at ' + at)
}

function readTokens(source: string): Token[] {
  const tokens: Token[] = []
  let index = 0
  while (index < source.length) {
    const rest = source.slice(index)
    const space = /^\s+/.exec(rest)
    if (space) {
      index += space[0].length
      continue
    }
    const number = /^(\d+(\.\d+)?|\.\d+)/.exec(rest)?.[0]
    const name = /^[A-Za-z_]\w*/.exec(rest)?.[0]
    const text = number ?? name ?? SIGNS.find(sign => rest.startsWith(sign)) ?? syntaxError(index + 1)
    tokens.push({ type: number ? 'number' : name ? 'name' : 'sign', text, at: index + 1 })
    index += text.length
  }
  return [...tokens, { type: 'end', text: '', at: source.length + 1 }]
}

export function evaluate(source: string, variables: Record<string, number> = {}): number {
  const tokens = readTokens(source)
  let position = 0
  const next = () => tokens[position]!
  const accept = (text: string) => next().type === 'sign' && next().text === text && Boolean(++position)
  const expect = (text: string) => accept(text) || syntaxError(next().at)

  function conditional(): Work {
    const test = or()
    if (!accept('?')) return test
    const whenTrue = conditional()
    expect(':')
    const whenFalse = conditional()
    return () => (test() ? whenTrue() : whenFalse())
  }

  function or(): Work {
    const left = and()
    if (!accept('||')) return left
    const right = or()
    return () => Number(Boolean(left() || right()))
  }

  function and(): Work {
    const left = binary(0)
    if (!accept('&&')) return left
    const right = and()
    return () => Number(Boolean(left() && right()))
  }

  function binary(level: number): Work {
    const operators = LEVELS[level]
    if (!operators) return power()
    let left = binary(level + 1)
    while (next().type === 'sign' && Object.hasOwn(operators, next().text)) {
      const { text, at } = next()
      position++
      const first = left
      const second = binary(level + 1)
      left = () => {
        const a = first()
        const b = second()
        if (b === 0 && (text === '/' || text === '%')) throw new Error('Division by zero at ' + at)
        return operators[text]!(a, b)
      }
    }
    return left
  }

  function power(): Work {
    const isSigned = next().text === '-' || next().text === '+'
    const base = unary()
    const { at } = next()
    if (!accept('**')) return base
    if (isSigned) syntaxError(at)
    const exponent = power()
    return () => base() ** exponent()
  }

  function unary(): Work {
    if (accept('+')) return unary()
    if (!accept('-')) return primary()
    const value = unary()
    return () => -value()
  }

  function primary(): Work {
    const token = next()
    if (accept('(')) {
      const inner = conditional()
      expect(')')
      return inner
    }
    if (token.type !== 'number' && token.type !== 'name') syntaxError(token.at)
    position++
    if (token.type === 'number') return () => Number(token.text)
    if (accept('(')) return call(token)
    if (!Object.hasOwn(variables, token.text)) throw new Error('Unknown name ' + token.text + ' at ' + token.at)
    return () => variables[token.text]!
  }

  function call(name: Token): Work {
    const action = FUNCTIONS.get(name.text)
    if (!action) throw new Error('Unknown name ' + name.text + ' at ' + name.at)
    const values = [conditional()]
    while (accept(',')) values.push(conditional())
    if (values.length > 1 && !MANY_ARGUMENTS.includes(name.text)) syntaxError(next().at)
    expect(')')
    return () => action(...values.map(value => value()))
  }

  const result = conditional()
  if (next().type !== 'end') syntaxError(next().at)
  return result()
}
`,
  },
  wrong: [
    {
      name: 'takes a minus before a power',
      edits: [
        {
          file: 'src/calc.ts',
          find: '    if (isSigned) syntaxError(at)\n',
          put: '',
        },
      ],
    },
  ],
}
