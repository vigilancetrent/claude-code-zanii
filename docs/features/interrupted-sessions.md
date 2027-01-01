# Interrupted sessions

When ccz is killed, crashes, or the machine restarts in the middle of a turn, the next interactive start in the same project folder tells you which session was interrupted and how to continue it.

## What you see

At start, ccz adds one notice to the screen. It lists up to 3 interrupted sessions, newest first. Each entry shows when the session was last active, the start of your request, and the exact command to continue it:

```
Sessions in this folder were interrupted in the middle of a turn. To continue one:
  2 hours ago: fix the login bug in the billing page
    ccz --resume 11111111-2222-3333-4444-555555555555
  3 days ago: run the migration
    stopped soon after start, so a restart may fail the same way
    ccz --resume 66666666-7777-8888-9999-000000000000
```

The notice is for you only. It is a local system message and is not sent to the model.

"Stopped soon after start" means the turn began less than 60 seconds after that ccz process started. That pattern is typical of a crash loop, so continuing may fail the same way.

After you resume an interrupted session (`ccz --resume <id>`, `ccz --continue`, or `/resume`), its marker is deleted and the notice does not come back for it.

## How it works

1. When a turn starts in the main interactive session, ccz writes `running/<session id>.json` under the ccz config home (`~/.zaniicode`). The file holds the session id, the project folder, the process id, the time the process started, the time the turn started, and the first 120 characters of the request. It is written to a temporary name and then renamed, so a reader never sees half a file.
2. The marker is removed when the turn ends for any normal reason (finished, cancelled, error shown) and on clean shutdown.
3. At interactive start, ccz reads the markers for the current project folder. A marker counts as interrupted when its process is gone. If a process with that id is alive, ccz asks the operating system when that process started (`ps` on macOS and Linux, PowerShell on Windows, 5 second limit). A different start time means the id was reused by another program, so the marker counts as interrupted. If the start time cannot be read, the process is treated as still running.
4. Markers that are older than 14 days, unreadable, or whose transcript no longer exists are deleted without a notice. The marker of the current process is ignored.

A failure to write or remove a marker is logged to the debug log and never stops the turn.

Print mode (`-p`), remote mode, helper agents and teammates do not write or read markers.

## Setting

`resumeInterruptedSessions` in `settings.json`:

| Value | Behaviour |
|-------|-----------|
| `"notify"` (default) | Markers are written. The notice is shown at start. |
| `"off"` | No markers are written or read. No notice. |

## Automatic continuation was left out on purpose

ccz does not continue an interrupted turn by itself. Sending a message to the model without you could repeat a destructive step, for example a migration, a delete, a push or a payment call that had already run before the interruption.

To add it safely, ccz would need all of these:

- A record of each tool call that started and whether it finished, so a half-done step is known.
- A rule that a turn is only continued when every started tool call was read-only or is known to be safe to repeat.
- The permission mode of the continued turn forced to ask before any write or command.
- The crash loop guard as a hard stop: no automatic continuation for a session that stopped soon after start, and a limit of one automatic attempt per session.
- A separate opt-in setting value, off by default.

## Limits

- The "when" in the notice is the last write to the transcript, or the start of the turn if that is later. It is close to the time of the interruption, not exact.
- Resuming with `--fork-session` creates a new session id, so the marker of the original session stays until it is 14 days old or the original is resumed.
- If another ccz window is running a turn in the same folder, each start checks its process start time. On Windows this costs one PowerShell call.

## Where the code lives

- `src/utils/interruptedSessions/turnMarker.ts`: the marker file (parse, atomic write, remove, list).
- `src/utils/interruptedSessions/interruptedSessions.ts`: pure rules (interrupted or not, crash loop flag, order and limit, notice text).
- `src/utils/interruptedSessions/sessionTurnMarker.ts`: ties the rules to the running session (setting, process probe, transcript check).
- `src/hooks/notifs/useInterruptedSessionsNotice.ts`: the startup notice and marker removal on resume.
- `src/screens/REPL.tsx`: writes the marker in `onQuery` and removes it when the query guard goes idle.
- Tests: `src/utils/interruptedSessions/__tests__/`.
