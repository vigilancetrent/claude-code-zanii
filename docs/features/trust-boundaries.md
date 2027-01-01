# Trust boundaries

**This change can break a script.** Shell commands, hooks, MCP servers and helper programs started by ccz no longer receive your model provider keys or cloud credentials. A script that calls a model API or a cloud command line tool from the shell, and reads its key from the environment, will fail with a missing key. To keep one variable, add its name to your user settings file (`~/.zaniicode/settings.json`):

```json
{ "subprocessEnvKeep": ["OPENAI_API_KEY"] }
```

This page covers three limits on what a cloned repository or a child process can reach. All three are on by default. None has a switch that turns it off as a whole.

## 1. Secret files in auto mode

In auto mode, Read, Grep, Glob and the other read-only tools that take a path used to read any file without a prompt. They now ask you first when the path looks like a secret. Where no prompt can be shown (background helpers, headless runs), the read is denied.

The list:

- `.env` and `.env.*` files. `.env.example`, `.env.sample` and `.env.template` are not on the list.
- Private key names: `id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519`, `*.pem`, `*.key`, `*.p12`, `*.pfx`.
- Anything inside `.ssh`, `.aws`, `.gnupg`, `.azure` or `.kube`.
- `.docker/config.json`, `.npmrc`, `.netrc`, `.git-credentials`.
- `.credentials.json` (the ccz and Claude sign-in files).

Names are matched without regard to letter case. A symlink that points at one of these files is treated the same way. Paths with Windows tricks that can hide the real name (trailing dots, alternate data streams, short names, network paths) also ask, except inside the system temporary folder, whose own path is often in short form.

What still works without a prompt:

- A Read allow rule that covers the path, for example `Read(.env)` in `permissions.allow`.
- An allow rule for the whole tool.
- Every file that is not on the list.

Grep: when you search a folder in auto mode, files on the list are left out of the results. To search one of them, give its path as the search path. That triggers the prompt, and the search runs after you approve. Glob returns file names only, so it lists these files but does not show their contents.

Your own `ask` rules for Read, Grep, Glob and the other tools on the auto mode safe list now win in auto mode. Before, the safe list overrode them.

`.zaniicode` is now a protected folder for edits, next to `.claude`, `.git`, `.vscode` and `.idea`. An edit to a file under a `.zaniicode` folder asks first, also in `acceptEdits` and `bypassPermissions` mode. In auto mode the classifier decides, as it does for `.claude`. Memory files, plans and the scratchpad are not affected.

These checks apply in auto mode only. In other modes reads work as before.

## 2. Scheduled tasks that come with a repository

Scheduled tasks are stored in `<project>/.claude/scheduled_tasks.json`. A cloned repository can contain that file. ccz now runs the tasks in it only after you approve that exact list in that project.

- When the file holds tasks you have not approved, ccz shows one notice. It lists each schedule and the first 100 characters of each prompt. Nothing runs.
- Run `/scheduled-tasks approve` to approve the list. In a headless run use `ccz -p "/scheduled-tasks approve"`.
- Run `/scheduled-tasks` with no argument to see the tasks and whether they are approved.
- Tasks you create or delete through the cron tools in a session are approved as they are written, as long as the list before the change was approved.
- If the file changes in any other way (a `git pull`, an editor, a script), the approval no longer matches and the notice appears again.
- The `permanent` flag, which removes the 7 day limit on recurring tasks, counts only when it was part of the list you approved. The notice marks such tasks with "never expires".
- A scheduled task cannot run the approval command.

The approval is stored outside the project, in `~/.zaniicode/scheduled-task-approvals.json`, keyed by the project path with a hash of the task list.

After you upgrade, existing tasks in a project file need one approval.

## 3. Provider keys in child processes

Shell commands from the Bash and PowerShell tools, hooks, MCP servers, language servers and helper programs get a copy of the environment with these variables removed:

- `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GROK_API_KEY`, `XAI_API_KEY`, `DEEPSEEK_API_KEY`
- `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_FOUNDRY_API_KEY`, `ANTHROPIC_CUSTOM_HEADERS`
- `AWS_BEARER_TOKEN_BEDROCK`
- The `INPUT_` copy of each name above

Credentials for cloud tools stay in place by default, so `aws`, `gcloud`, `az` and `terraform` keep working in the shell: `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `GOOGLE_APPLICATION_CREDENTIALS`, `AZURE_CLIENT_SECRET` and `AZURE_CLIENT_CERTIFICATE_PATH`. With `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`, or in a managed run, those are removed too, together with the `OTEL_EXPORTER_OTLP_*HEADERS` variables and the GitHub Actions runtime and identity tokens.

A user name and password inside any `*_BASE_URL` value is also removed, for example `https://user:secret@host/v1` becomes `https://host/v1`.

ccz itself keeps all of these. Only child processes lose them.

To keep a variable, list it in `subprocessEnvKeep`. The setting is read from user settings, `--settings` and managed settings. It is not read from a project's `.claude/settings.json` or `.claude/settings.local.json`, so a repository cannot switch it on.

An MCP server keeps every variable that its own config sets in `env`, including values written as `${OPENAI_API_KEY}`.

When `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` is set, or in a Conductor managed run, `subprocessEnvKeep` is ignored.

## Where the code lives

| Part | File |
|---|---|
| Secret path list | `src/utils/permissions/sensitivePaths.ts` |
| Auto mode read check and ask rule check | `src/utils/permissions/sensitiveReadGuard.ts`, called from `src/utils/permissions/permissions.ts` |
| Grep result filter | `packages/builtin-tools/src/tools/GrepTool/GrepTool.ts` |
| Protected folder list | `DANGEROUS_DIRECTORIES` in `src/utils/permissions/filesystem.ts` |
| Task approval record and notice | `src/utils/cronTaskApproval.ts` |
| Scheduler gate | `src/utils/cronScheduler.ts`, `src/utils/cronTasks.ts` |
| Approval command | `src/commands/scheduled-tasks/` |
| Child process environment | `src/utils/subprocessEnv.ts` |
| `subprocessEnvKeep` schema | `src/utils/settings/types.ts` |

Tests sit next to each file in `__tests__/`.
