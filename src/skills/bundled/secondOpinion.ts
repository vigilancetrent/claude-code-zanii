import { registerBundledSkill } from '../bundledSkills.js'

const PROMPT = `# Second opinion

Get a review of the current work from a different coding tool on this computer, then judge what it says yourself.

1. Find what to review: the user's words below, or else \`git diff HEAD\`. If there is nothing to review, say so and stop.
2. Find an installed tool, in this order, and skip the one that runs on the same model as you:
   - \`codex\`: \`codex exec --sandbox read-only "<question>"\`
   - \`claude\`: \`claude -p "<question>" --permission-mode plan\`
   If none is installed, say so and stop. Do not install anything.
3. Ask one self-contained question: what the change is for, which files to read, and that you want real bugs with file, line and a failing example. Say that it must not change files. Never include keys, tokens or the contents of secret files.
4. Check every point it raises against the code. Its answer is a claim, not a fact. Run something to prove a bug when you can.
5. Report the points you confirmed, the ones you rejected and why, and which tool was asked. Do not change code unless the user asked for fixes.

This sends code to that tool's provider and uses the user's allowance there. The user started this command, so go ahead, but ask at most twice.`

export function registerSecondOpinionSkill(): void {
  registerBundledSkill({
    name: 'second-opinion',
    description:
      'Have another coding tool on this computer (Codex or Claude Code) review the current work, then check what it says.',
    argumentHint: '[what to review]',
    userInvocable: true,
    disableModelInvocation: true,
    async getPromptForCommand(args) {
      return [
        {
          type: 'text',
          text: `${PROMPT}\n\n## What to review\n${args || 'The uncommitted changes.'}`,
        },
      ]
    },
  })
}
