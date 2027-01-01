# Session goal

A session goal is one statement of what "done" means for a session. You set it once with `/goal`. ccz keeps it across compaction, resume, fork and restart, and keeps it in front of the model.

## Commands

| Command | What it does |
| --- | --- |
| `/goal <text>` | Sets the goal and makes it active. Asks before replacing a goal that is not complete. Limit: 4,000 characters. |
| `/goal` or `/goal status` | Shows the goal, its status, time and tokens. No model turn. |
| `/goal pause` | Pauses the goal. No model turn. |
| `/goal resume` | Makes a paused goal active again and starts a turn. |
| `/goal complete` | Marks the goal complete. No model turn. |
| `/goal clear` | Removes the goal. No model turn. |
| `/goal continue` | Resets the round counter after the round limit was reached. |

Statuses: active, paused, blocked, budget limited, usage limited, max turns reached, complete.

## What the model sees

While the goal is active, the system prompt has one short section after the cache boundary. It states the goal text and tells the model to work toward it, to say plainly when it cannot be reached, and to call the goal tool when it is complete. There is no section when there is no goal or when the goal is not active.

The goal is in the prompt, not in the message history. Compaction rewrites the history and leaves the prompt alone, so the goal survives compaction by construction.

The goal text is escaped before it goes into the prompt or into a continuation message. A goal that contains tags such as a system reminder cannot close its own block or pass as a harness message.

On Claude 5 models the section is fixed for the conversation, because those models tie their reasoning to the exact prompt. There the section is refreshed after compaction or `/clear`. A goal set in the middle of a conversation still reaches the model at once through the message that `/goal <text>` adds.

## The goal tool

The model can call `GoalTool` with status `complete` or `blocked` and a reason. `complete` marks the goal complete and shows a usage report. `blocked` keeps the goal active and stores the reason. The goal becomes blocked only after the same reason is reported three times in a row. The tool is a deferred tool, so it costs no prompt space until it is used. It returns an error when there is no goal. The tool result line tells the user that the model changed the status.

## Resume, fork and restart

The goal is stored as an entry in the session transcript, so it needs no second file. `--continue`, `--resume` and the resume picker load it. `/branch` copies the goal into the new session. `--fork-session` loads the goal under the new session id.

## Automatic continuation

While a goal is active, ccz starts another turn when the model stops, and restates the goal. It stops when the goal is complete, paused or blocked, after 150 rounds, or when a token budget is used up. Each round records a `goal_continuation` harness event.

It never runs after you cancel a turn: Ctrl+C or Escape pauses the goal. Queued user input always goes first. It does not run in plan mode or for helper agents.

To keep the goal in the prompt without automatic turns, set this in settings.json:

```json
{ "goalContinuation": false }
```

## Switches

- Build flag `GOAL`: on in the default build. It gates the command, the tool, the prompt section and continuation.
- Setting `goalContinuation`: default true. False turns off automatic turns only.
- Nothing changes for a session that never sets a goal.

## Where the code lives

- `src/commands/goal/`: the `/goal` command.
- `src/services/goal/goalState.ts`: the status changes.
- `src/services/goal/goalStorage.ts`: saving, loading and copying to a fork.
- `src/services/goal/prompts.ts`: the prompt section and the continuation messages.
- `src/constants/prompts.ts`: where the `session_goal` section is added.
- `src/hooks/useGoalContinuation.ts`: automatic continuation.
- `packages/builtin-tools/src/tools/GoalTool/`: the tool.
- Tests: `src/services/goal/__tests__/`.
