import { describe, expect, test } from 'bun:test'
import { relative, resolve } from 'path'

const PROJECT_ROOT = resolve(__dirname, '..', '..', '..', '..', '..', '..')
const RUNNER = `./${relative(PROJECT_ROOT, resolve(__dirname, 'readFirstRule.runner.ts')).replace(/\\/g, '/')}`

describe('read-first rule', () => {
  test('passes in its own process, away from module mocks of other tests', async () => {
    const run = Bun.spawn(['bun', 'test', RUNNER], {
      cwd: PROJECT_ROOT,
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const exitCode = await run.exited
    const output = `${await new Response(run.stderr).text()}\n${await new Response(run.stdout).text()}`
    expect(`exit ${exitCode}\n${output.slice(-3000)}`).toStartWith('exit 0\n')
  }, 60_000)
})
