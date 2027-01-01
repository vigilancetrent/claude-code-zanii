# Reliability fixes

Five bug fixes. All are on by default. One optional switch is described in section 2.

## 1. Transcript entries are no longer lost without notice

Before: the session write queue took a batch out of the queue before writing it. A write error (full disk, lost network share) was not caught, so the batch was gone and callers waiting on it were never released. When more than 1,000 entries were waiting, the oldest were dropped and reported as written. A large resume or fork could reach that number on a healthy disk.

Now:

- A batch stays in the queue until its write succeeds.
- A failed write is retried after 200 ms, 1 second and 3 seconds.
- When the last retry fails, the waiting callers are released with `false` (not written), the error is logged with the file path and the number of entries, and the user sees one warning that the session is not being saved. Interactive sessions show it as a notification. Print mode writes it to standard error. The warning is shown once per process.
- The queue limit is 100,000 entries per file. An entry refused at the limit is reported as not written. Nothing already queued is dropped.
- Later entries are tried again, so saving resumes when the disk recovers.

Code: `src/utils/transcriptWriteQueue.ts` (queue), `src/utils/sessionStorage.ts` (use and warning), `src/hooks/notifs/useTranscriptNotSavedNotification.ts`. Tests: `src/utils/__tests__/transcriptWriteQueue.test.ts`.

## 2. A rejected settings file is reported in print mode

Before: a settings file that fails validation is not loaded at all, so its deny rules and hooks do not apply. Interactive sessions show a dialog. Print mode (`-p`) and SDK runs said nothing.

Now a non-interactive run prints a warning on standard error. It names the file, lists the first three validation problems, and says that the file's permission rules and hooks are NOT in effect. The run then carries on as before.

Set `CCZ_STRICT_SETTINGS=1` to make such a run exit with code 1 instead. The switch is off by default. Interactive behaviour is unchanged.

Code: `src/utils/settings/rejectedSettingsWarning.ts`, called from `src/main.tsx`. Tests: `src/utils/settings/__tests__/rejectedSettingsWarning.test.ts`.

## 3. `ccz update` works on Windows

Cause: the version check started `npm` by its bare name. On Windows that runs `npm.cmd` through `cmd.exe`, and a batch file started by a quoted bare name reads its own folder as the current folder. npm then looked for its files under the home folder and failed with "Cannot find module ...npm-prefix.js". The bun check used `which`, which does not exist in `cmd`, so bun was never found on Windows.

Now the program is looked up on `PATH` first (`npm.cmd` on Windows, `npm` elsewhere) and started by its full path. No shell command line is built from text, and the package name is still the constant `NPM_PACKAGE_NAME`. The time limit is 30 seconds. The failure message says what failed: npm was not found, npm could not be started, the registry did not answer in time, or npm's own error text.

Code: `src/cli/updateVersionCheck.ts` (pure parts), `src/cli/updateCCB.ts`. Tests: `src/cli/__tests__/updateVersionCheck.test.ts`.

## 4. Two flaky tests

- Conductor, "a ... answer does not end the wait, and a good one after it counts". The test replaced the answer file from a timer while the reader could have the file open. On Windows that rename fails with `EPERM`. The test now writes each answer from the pause between two reads, so it does not depend on time. `src/conductor/questions.ts` has a test-only hook, `setPollPauseForTests`, for this. Normal runs still pause 100 ms between reads.
- Release scripts. `scripts/release/verify.mjs` refused a public key that starts with a dash when passed as `--public-key <text>`, because the key was read as an option. About one key in 64 starts with a dash, so this was a real fault for users and is fixed in the script. The test suite now verifies a release with such a key on every run.

## 5. Tests remove their temporary folders

These test files created folders in the system temp folder and left them there. Each now removes what it created, with retries so a Windows file lock does not fail the test:

- `src/cli/handlers/__tests__/work.test.ts` (`zanii-work-*`, `zanii-cfg-*`)
- `src/utils/__tests__/zaniiAgent.test.ts` (`zanii-test-*`)
- `packages/builtin-tools/src/tools/SessionSearchTool/__tests__/searchSessions.test.ts` (`session-search-*`)
- `src/utils/__tests__/partialReadChanged.test.ts` (`prc-*`)
- `packages/builtin-tools/src/tools/BashTool/__tests__/filesShownByCat.test.ts` (`cat-*`)
- `packages/@ant/claude-for-chrome-mcp/src/__tests__/efficiency.test.ts` (`site-notes-*`)

Folders named `tracker-test-cfg*`, `conductor-step*`, `promises*`, `keep-busy*`, `step*`, `waste*` and `rp*` do not come from this repository. They are made by the Python tests of the separate `zanii-conductor` project.
