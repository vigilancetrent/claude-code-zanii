import { registerBundledSkill } from '../bundledSkills.js'

const PROMPT = `# Best of several attempts

Solve one hard task more than once, separately, then keep the attempt that proves itself.

## Before you start
1. The project must be a git repository with a clean working tree. If it is not, say so and stop.
2. Decide how success is checked: the project's tests, or a small check you write from the request. Write it down before any attempt starts. An attempt must not change that check.
3. Use 2 attempts unless the user asks for another number. Never use more than 4. If the active model server handles one request at a time, start them one after another.

## Attempts
Start each attempt with the Agent tool and \`isolation: "worktree"\`. Give every attempt the full request and the check. Tell each one to take a different approach, and do not show it the other attempts. Ask for the worktree path, the branch, a list of changed files and the result of the check.

## Choose
1. Run the check yourself in every worktree. Do not rely on what an attempt says about itself.
2. Drop attempts that fail. If all fail, report why and stop. Do not merge a failing attempt.
3. Between passing attempts, read both diffs. Prefer the one that covers more of the request, then the smaller and simpler one.
4. Bring the chosen diff into the working tree without committing it, and run the check again there.

## Report
Say which attempt won and why, the check results of each attempt, and what the losing attempt did better if anything. Leave the other worktrees in place and name them, so the user can look at them or remove them.`

export function registerBestOfSkill(): void {
  registerBundledSkill({
    name: 'best-of',
    description:
      'Solve one hard task in two or more separate attempts and keep the one that passes the checks. Costs a multiple of a normal run.',
    argumentHint: '[attempts] <task>',
    userInvocable: true,
    disableModelInvocation: true,
    async getPromptForCommand(args) {
      return [
        {
          type: 'text',
          text: `${PROMPT}\n\n## Task\n${args || 'Ask the user which task to solve.'}`,
        },
      ]
    },
  })
}
