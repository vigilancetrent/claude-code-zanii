import chalk from 'chalk'
import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { NPM_PACKAGE_NAME } from '../constants/product.js'
import { logForDebugging } from '../utils/debug.js'
import { distRoot } from '../utils/distRoot.js'
import { execFileNoThrowWithCwd } from '../utils/execFileNoThrow.js'
import { gracefulShutdown } from '../utils/gracefulShutdown.js'
import { writeToStdout } from '../utils/process.js'
import { which } from '../utils/which.js'
import {
  classifyNpmViewResult,
  describeVersionCheckFailure,
  isVersionAtLeast,
  type PackageManager,
  packageManagerProgramName,
  VERSION_CHECK_TIMEOUT_MS,
  type VersionCheckOutcome,
} from './updateVersionCheck.js'

const PACKAGE_NAME = NPM_PACKAGE_NAME

function getCurrentVersion(): string {
  // Read version from the nearest package.json (walks up from dist root)
  try {
    const pkgPath = join(distRoot, '..', 'package.json')
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'))
      if (pkg.version) return pkg.version
    }
  } catch {
    // fallback
  }
  return MACRO.VERSION
}

/**
 * Detect whether the current installation was done via bun.
 * Checks if the binary path contains "bun" or if bun's global install dir has our package.
 */
function isBunInstallation(): boolean {
  // Check if the running binary is under bun's global install path
  const execPath = process.execPath
  if (execPath.includes('bun')) {
    return true
  }

  // Check bun's global install directory
  const bunGlobalDir = join(homedir(), '.bun', 'install', 'global')
  if (existsSync(join(bunGlobalDir, 'node_modules', PACKAGE_NAME))) {
    return true
  }

  return false
}

async function checkLatestVersion(): Promise<VersionCheckOutcome> {
  const program = packageManagerProgramName('npm')
  const programPath = await which(program)
  if (!programPath) {
    return { kind: 'program-not-found', program }
  }
  const timeoutSignal = AbortSignal.timeout(VERSION_CHECK_TIMEOUT_MS)
  const result = await execFileNoThrowWithCwd(
    programPath,
    ['view', `${PACKAGE_NAME}@latest`, 'version', '--prefer-online'],
    { abortSignal: timeoutSignal, cwd: homedir() },
  )
  const outcome = classifyNpmViewResult(result, {
    program,
    timedOut: timeoutSignal.aborted,
    timeoutMs: VERSION_CHECK_TIMEOUT_MS,
  })
  if (outcome.kind !== 'found') {
    logForDebugging(`npm view failed: ${result.error ?? ''} ${result.stderr}`)
  }
  return outcome
}

export async function updateCCB(): Promise<void> {
  const currentVersion = getCurrentVersion()
  writeToStdout(`Current version: ${currentVersion}\n`)

  // Determine package manager
  const hasBun = (await which(packageManagerProgramName('bun'))) !== null
  const useBun = isBunInstallation()
  const pkgManager: PackageManager = useBun && hasBun ? 'bun' : 'npm'

  writeToStdout(`Package manager: ${pkgManager}\n`)
  writeToStdout('Checking for updates...\n')

  const versionCheck = await checkLatestVersion()
  if (versionCheck.kind !== 'found') {
    process.stderr.write(chalk.red('Failed to check for updates') + '\n')
    process.stderr.write(`${describeVersionCheckFailure(versionCheck)}\n`)
    await gracefulShutdown(1)
    return
  }
  const latestVersion = versionCheck.version

  // Already up to date?
  if (isVersionAtLeast(currentVersion, latestVersion)) {
    writeToStdout(chalk.green(`ccz is up to date (${currentVersion})`) + '\n')
    await gracefulShutdown(0)
    return
  }

  writeToStdout(
    `New version available: ${latestVersion} (current: ${currentVersion})\n`,
  )
  writeToStdout(`Installing update via ${pkgManager}...\n`)

  try {
    if (pkgManager === 'bun') {
      execSync(`bun install -g ${PACKAGE_NAME}@latest`, {
        stdio: 'inherit',
        cwd: homedir(),
        timeout: 120_000,
      })
    } else {
      execSync(`npm install -g ${PACKAGE_NAME}@latest`, {
        stdio: 'inherit',
        cwd: homedir(),
        timeout: 120_000,
      })
    }

    writeToStdout(
      chalk.green(
        `Successfully updated from ${currentVersion} to ${latestVersion}`,
      ) + '\n',
    )
  } catch (error) {
    process.stderr.write(chalk.red('Update failed') + '\n')
    process.stderr.write(`${error}\n`)
    process.stderr.write('\n')
    process.stderr.write('Try manually updating with:\n')
    if (pkgManager === 'bun') {
      process.stderr.write(
        chalk.bold(`  bun install -g ${PACKAGE_NAME}@latest`) + '\n',
      )
    } else {
      process.stderr.write(
        chalk.bold(`  npm install -g ${PACKAGE_NAME}@latest`) + '\n',
      )
    }
    await gracefulShutdown(1)
  }

  await gracefulShutdown(0)
}
