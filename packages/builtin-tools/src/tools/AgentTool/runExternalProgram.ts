import { spawn } from 'node:child_process'
import treeKill from 'tree-kill'
import {
  outputCutNotice,
  type RunnerFailure,
  STDERR_TAIL_CHARS,
  tailOf,
} from './externalRunner.js'

export type ExternalProgramRun = {
  file: string
  args: string[]
  input: string
  cwd: string
  env: NodeJS.ProcessEnv
  timeoutMs: number
  maxOutputChars: number
  signal: AbortSignal
}

export type ExternalProgramResult =
  | { status: 'succeeded'; output: string }
  | { status: 'failed'; failure: RunnerFailure; stderrTail: string }
  | { status: 'cancelled' }

type StopReason = 'timeout' | 'cancelled' | undefined

export function runExternalProgram(
  run: ExternalProgramRun,
): Promise<ExternalProgramResult> {
  return new Promise(resolve => {
    if (run.signal.aborted) {
      resolve({ status: 'cancelled' })
      return
    }
    let output = ''
    let totalOutputChars = 0
    let stderrTail = ''
    let stopReason: StopReason
    let settled = false
    const child = spawn(run.file, run.args, {
      cwd: run.cwd,
      env: run.env,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    const stopChildTree = (reason: StopReason): void => {
      if (stopReason !== undefined) return
      stopReason = reason
      if (child.pid !== undefined) treeKill(child.pid, 'SIGKILL')
    }
    const onAbort = (): void => stopChildTree('cancelled')
    const timer = setTimeout(() => stopChildTree('timeout'), run.timeoutMs)
    run.signal.addEventListener('abort', onAbort, { once: true })

    const settle = (result: ExternalProgramResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      run.signal.removeEventListener('abort', onAbort)
      resolve(result)
    }
    const fail = (failure: RunnerFailure): void =>
      settle({ status: 'failed', failure, stderrTail })

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      totalOutputChars += chunk.length
      const room = run.maxOutputChars - output.length
      if (room > 0) output += chunk.slice(0, room)
    })
    child.stderr.on('data', (chunk: string) => {
      stderrTail = tailOf(stderrTail + chunk, STDERR_TAIL_CHARS)
    })
    child.stdin.on('error', (error: Error) => {
      stderrTail = tailOf(
        `${stderrTail}\n[ccz could not write the task to standard input: ${error.message}]`,
        STDERR_TAIL_CHARS,
      )
    })
    child.on('error', error => fail({ kind: 'start', message: error.message }))
    child.on('close', (code, signal) => {
      if (stopReason === 'cancelled') return settle({ status: 'cancelled' })
      if (stopReason === 'timeout')
        return fail({ kind: 'timeout', timeoutMs: run.timeoutMs })
      if (code !== 0) return fail({ kind: 'exit', code, signal })
      if (output.trim() === '') return fail({ kind: 'empty' })
      const droppedChars = totalOutputChars - output.length
      settle({
        status: 'succeeded',
        output:
          droppedChars > 0
            ? output + outputCutNotice(run.maxOutputChars, droppedChars)
            : output,
      })
    })
    child.stdin.end(run.input)
  })
}
