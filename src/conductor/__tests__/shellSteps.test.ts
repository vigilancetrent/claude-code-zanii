import { describe, expect, test } from 'bun:test'
import {
  changesFiles,
  checkKindsOf,
  isDeployStep,
  isPushStep,
} from '../commandKinds.js'
import { readShellSteps } from '../shellSteps.js'

function statuses(command: string, succeeded: boolean): string {
  return readShellSteps(command, succeeded)
    .map(({ text, status }) => `${text}=${status}`)
    .join(' ')
}

describe('what an exit status proves about each step', () => {
  test.each([
    ['a && b', true, 'a=passed b=passed'],
    ['a && b', false, 'a=unknown b=failed'],
    ['a; b', true, 'a=unknown b=passed'],
    ['a || b', true, 'a=unknown b=unknown'],
    ['a || b', false, 'a=failed b=failed'],
    ['a || true', true, 'a=unknown true=unknown'],
    ['a || exit 1', true, 'a=passed exit 1=unknown'],
    ['a | tail -5', true, 'a=unknown tail -5=passed'],
    [
      'set -o pipefail; a | tail',
      true,
      'set -o pipefail=unknown a=passed tail=passed',
    ],
    [
      'set -euo pipefail\na\nb',
      true,
      'set -euo pipefail=passed a=passed b=passed',
    ],
    ['a && echo ok', false, 'a=failed echo ok=failed'],
    ['a; echo done', true, 'a=unknown echo done=passed'],
    ['a &', true, 'a=unknown'],
    ['a 2>&1', true, 'a 2>&1=passed'],
    ['a "x && y; z"', true, 'a "x && y; z"=passed'],
    ['(cd x && a)', true, '(cd x && a)=passed'],
    ['# note\na', true, 'a=passed'],
    [
      "cat > f <<'EOF'\na && b\nEOF\nc",
      true,
      "cat > f <<'EOF'=unknown c=passed",
    ],
  ])('%p with success %p', (command, succeeded, expected) => {
    expect(statuses(command, succeeded)).toBe(expected)
  })
})

describe('what a step is', () => {
  test.each([
    ['CI=1 npm run test:unit', ['tests']],
    ['npx vitest run src', ['tests']],
    ['python -m pytest -q', ['tests']],
    ['node dist/foo.test.js', ['tests']],
    ['npx tsc --noEmit', ['types']],
    ['npx tsc', ['build', 'types']],
    ['bunx biome check .', ['lint']],
    ['docker build -t app .', ['build']],
    ['cat jest.config.js', []],
    ['grep -r "npm test" .', []],
    ['git commit -m "run npm test"', []],
    ['npm install --save-dev jest', []],
    ['npx jest --version', []],
    ['echo npm test', []],
  ] as [string, string[]][])('%p is %p', (command, kinds) => {
    expect(checkKindsOf(command).kinds).toEqual(kinds as never)
  })

  test('pushes, deploys and file changes', () => {
    expect(isPushStep('git -C repo push origin main')).toBe(true)
    expect(isPushStep('git push --dry-run')).toBe(false)
    expect(isPushStep('git commit -m "git push later"')).toBe(false)
    expect(isDeployStep('npx wrangler deploy')).toBe(true)
    expect(isDeployStep('./scripts/deploy.sh prod')).toBe(true)
    expect(isDeployStep('cat deploy.sh')).toBe(false)
    expect(changesFiles('sed -i s/a/b/ x.ts')).toBe(true)
    expect(changesFiles('echo hi > notes.md')).toBe(true)
    expect(changesFiles('npm test > /dev/null 2>&1')).toBe(false)
    expect(changesFiles('node -e "a => b"')).toBe(false)
  })
})
