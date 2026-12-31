import { registerBundledSkill } from '../bundledSkills.js'

export const CONDUCTOR_JOB_SKILL_NAME = 'conductor-job'

export function getConductorHome(): string | null {
  const home = process.env.CCZ_CONDUCTOR_HOME
  return home && home.trim().length > 0 ? home : null
}

export function buildConductorJobPrompt(home: string, request: string): string {
  const lines = [
    '# Send work to Zanii Conductor',
    '',
    `Conductor checkout: \`${home}\`. Run every command below from that folder.`,
    '',
    '1. Write a JSON file outside the Conductor checkout with this shape:',
    '   `{ "title": "...", "brief": "...", "cwd": "<absolute project folder>", "check": "sh: <command that proves the work>" }`',
    '2. Submit it: `python -m conductor_app submit --json <file>`. It prints `{ "job_id": "..." }`.',
    '3. Poll the verdict: `python -m conductor_app verdict <job_id> --json`. It prints `{ "job_id", "status", "outcome", "verdict_hash", "summary" }`. Wait between polls and stop once `status` is final.',
    '4. Report the job id, status, outcome, verdict hash and summary to the user.',
    '',
    'Rules:',
    '- Say a job passed only when `outcome` is exactly `verified_done`. Any other outcome, including `unverified`, means it did not pass. Say so plainly.',
    '- Do not edit Conductor state files by hand.',
  ]
  if (request) lines.push('', '## User Request', '', request)
  return lines.join('\n')
}

export function registerConductorJobSkill(): void {
  const home = getConductorHome()
  if (!home) return
  registerBundledSkill({
    name: CONDUCTOR_JOB_SKILL_NAME,
    description:
      'Queue work as a Zanii Conductor job, wait for its signed verdict, and report whether it passed.',
    userInvocable: true,
    async getPromptForCommand(args) {
      return [{ type: 'text', text: buildConductorJobPrompt(home, args) }]
    },
  })
}
