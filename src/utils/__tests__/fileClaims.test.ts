import { afterEach, expect, test } from 'bun:test'
import { claimFile, endAgentClaims, startAgentClaims } from '../fileClaims.js'

afterEach(() => {
  for (const id of ['a', 'b', 'child']) endAgentClaims(id)
})

test('two running agents cannot change the same file', () => {
  startAgentClaims('a', undefined, 'debugger: fix login')
  startAgentClaims('b', undefined, 'general-purpose')
  expect(claimFile('src/x.ts', 'a')).toBeUndefined()
  expect(claimFile('src/x.ts', 'a')).toBeUndefined()
  expect(claimFile('./src/x.ts', 'b')).toContain('debugger: fix login')
  expect(claimFile('src/x.ts', undefined)).toContain('another running agent')
  expect(claimFile('src/y.ts', 'b')).toBeUndefined()
})

test('the file is free when the agent ends, and helpers may use it', () => {
  startAgentClaims('a', undefined, 'a')
  startAgentClaims('child', 'a', 'child')
  claimFile('src/x.ts', 'a')
  expect(claimFile('src/x.ts', 'child')).toBeUndefined()
  endAgentClaims('a')
  expect(claimFile('src/x.ts', 'child')).toBeUndefined()
  expect(claimFile('src/x.ts', undefined)).toBeDefined()
})

test('the main conversation does not block its agents', () => {
  startAgentClaims('a', undefined, 'a')
  expect(claimFile('src/z.ts', undefined)).toBeUndefined()
  expect(claimFile('src/z.ts', 'a')).toBeUndefined()
})
