import { describe, expect, test } from 'bun:test'
import { checkReadOnlyConstraints } from '../readOnlyValidation.js'

const isReadOnly = (command: string) =>
  checkReadOnlyConstraints({ command } as never, false).behavior === 'allow'

describe('printing the exit status', () => {
  test('is allowed as plain text', () => {
    for (const command of [
      'echo $?',
      'echo "exit=$?"',
      'echo exit=$?',
      'echo "code: $?" done',
    ])
      expect([command, isReadOnly(command)]).toEqual([command, true])
  })

  test('nothing else gets through with it', () => {
    for (const command of [
      'echo $HOME',
      'echo "$? $(whoami)"',
      'echo $? > /etc/passwd',
      'echo "$?`id`"',
      'echo $?$(rm x)',
      'echo $?<(rm x)',
      'echo $? && rm x',
      `echo \${?}`,
      'echo $?;rm -rf x',
      'echo "$?" | sh',
      'echo $?\nrm x',
      'uniq --skip-chars=$?',
    ])
      expect([command, isReadOnly(command)]).toEqual([command, false])
  })
})
