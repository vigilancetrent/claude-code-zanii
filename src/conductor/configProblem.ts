export const CONDUCTOR_CONFIG_EXIT_CODE = 78

export function exitWithConfigProblem(problem: string): never {
  process.stderr.write(`ccz: ${problem.replaceAll('\n', ' ')}\n`)
  process.exit(CONDUCTOR_CONFIG_EXIT_CODE)
}
