# Monitor: live alerts from background commands

Monitor runs a command in the background and tells the model about each line it prints, while the model keeps working or waits.

## What it is for

- Watching a log for errors.
- Watching a server, build or deploy for a change of state.
- Polling a service and reacting when the answer changes.

For a single "tell me when it is finished", use a background Bash command instead. It sends one notice when it exits.

## How it behaves

| Behaviour | Value |
|---|---|
| What counts as an event | Each line printed to stdout |
| Grouping | Lines printed close together arrive in one notification, at most one notification per second and 40 lines each |
| Long lines | Cut at 2,000 characters |
| Time limit | 5 minutes by default, 30 minutes at most (`timeout_ms`). The model is told at expiry and can start the monitor again |
| Too much output | More than 30 notifications in 60 seconds stops the monitor, with a notice asking for a tighter filter |
| Errors | Stderr is written to the output file. If the command exits with an error, its last output is sent with the failure notice |
| Full output | Always in the task's output file |
| Stopping | The command exits, the time limit passes, or the task is stopped |

Text from the watched command is treated as data. Tags inside it are escaped before it reaches the model.

## The `/monitor` command

`/monitor <command>` starts a background command for you to view with Shift+Down. It does not send live alerts to the model and has no time limit. Ask the model to watch something when you want it to react.

## Where the code lives

- `packages/builtin-tools/src/tools/MonitorTool/MonitorTool.tsx`: the tool and its instructions.
- `src/tasks/LocalShellTask/monitorTask.ts`: starts the command, sends notifications, enforces the time limit.
- `src/tasks/LocalShellTask/monitorEventBatcher.ts`: turns output into grouped events and applies the limits.
- Tests: `src/tasks/LocalShellTask/__tests__/`.
