import { spawn } from 'node:child_process'

const OUTPUT_GRACE_MS = 5_000
const INTERRUPTED_EXIT_CODE = 130
const isWindows = process.platform === 'win32'
const running = new Set<number>()

export type Finished = {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  spawnError: string
}

export type ProcessOptions = {
  cwd: string
  timeoutMs: number
  input?: string
  env?: NodeJS.ProcessEnv
  onStdout?: (chunk: Buffer) => void
}

function stopTree(pid: number | undefined): void {
  if (!pid) return
  if (isWindows) {
    spawn('taskkill', ['/pid', String(pid), '/t', '/f'], {
      stdio: 'ignore',
      windowsHide: true,
    }).on('error', error => console.error(`could not stop ${pid}: ${error}`))
    return
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
  }
}

export function stopAllOnInterrupt(): void {
  const stop = () => {
    for (const pid of running) stopTree(pid)
    setTimeout(() => process.exit(INTERRUPTED_EXIT_CODE), 1_000)
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

export function runProcess(
  command: string,
  args: string[],
  options: ProcessOptions,
): Promise<Finished> {
  return new Promise(done => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      stdio: 'pipe',
      windowsHide: true,
      detached: !isWindows,
      env: { ...process.env, ...options.env },
    })
    const { pid } = child
    if (pid) running.add(pid)
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    let timedOut = false
    let grace: ReturnType<typeof setTimeout> | undefined

    const finish = (code: number | null, spawnError = '') => {
      clearTimeout(timer)
      clearTimeout(grace)
      if (pid) running.delete(pid)
      child.stdout.destroy()
      child.stderr.destroy()
      done({
        code,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
        timedOut,
        spawnError,
      })
    }
    const timer = setTimeout(() => {
      timedOut = true
      stopTree(pid)
      grace = setTimeout(() => finish(null), OUTPUT_GRACE_MS)
    }, options.timeoutMs)

    child.stdout.on('data', chunk => {
      stdout.push(chunk)
      options.onStdout?.(chunk)
    })
    child.stderr.on('data', chunk => stderr.push(chunk))
    child.on('error', error => finish(null, String(error)))
    child.on('exit', code => {
      clearTimeout(timer)
      clearTimeout(grace)
      grace = setTimeout(() => finish(code), OUTPUT_GRACE_MS)
    })
    child.on('close', code => finish(code))
    child.stdin.on('error', () => child.stdin.destroy())
    child.stdin.end(options.input ?? '')
  })
}
