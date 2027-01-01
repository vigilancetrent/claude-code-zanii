# Changelog

Release notes for Claude Code Zanii (`ccz`). `/release-notes` reads this file.

## 2.14.49 - 2027-01-02

Changes you may notice:

- Telemetry is off by default. The usage event logging and the remote feature flag client inherited from upstream no longer start. Earlier versions posted usage events to `api.anthropic.com` unless `DISABLE_TELEMETRY=1` was set. `CCZ_ENABLE_UPSTREAM_TELEMETRY=1` turns them back on.
- The keys of a chord may be up to 3 seconds apart (it was 1 second).

Fixes:

- Status line: `refreshInterval` now re-runs the command on a timer, the command receives the terminal size in `COLUMNS` and `LINES`, and the input includes `effort.level`.
- The compaction progress bar moves while the model is thinking, not only while it writes the summary.
- A keybindings file with invalid JSON, a misspelled modifier, a space next to `+` or an unknown action now gets a warning in the debug log, and the default binding stays.

New:

- Status line input: `thinking.enabled`, `fast_mode`, `prompt_id`, `workspace.repo`, `workspace.git_worktree`, `prompt_cache` and `pr`. The command re-runs when a rate limit window resets and when the prompt cache expires. `statusLine.hideVimModeIndicator` hides the built-in INSERT text.
- Keybindings: the action names `chat:increaseEffort`, `chat:decreaseEffort` and the `EffortSlider` names are accepted, so a file written for Claude Code loads.
- `vimInsertModeRemaps` maps a two-key sequence in INSERT mode to Escape, for example `jj`.
- Terminal switches, all off by default: `CLAUDE_CODE_ALT_SCREEN_FULL_REPAINT=1` repaints the whole screen each frame (for stale text in Windows Terminal), `CLAUDE_CODE_FORCE_SYNC_OUTPUT=1` forces synchronized output, `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1` forces the classic renderer, and `CLAUDE_CODE_BS_AS_CTRL_BACKSPACE=1` makes Ctrl+Backspace delete a word where the terminal sends `^H`.
- Settings `autoScrollEnabled`, `scrollSpeed`, `wheelScrollAccelerationEnabled` and `maxProseWidth`, the `/scroll-speed` command, and the `selection:clear` action.

## 2.14.48 - 2027-01-02

Changes you may notice:

- Security: in auto mode, reading a file that may hold credentials (`.env` files, key files, `.ssh`, `.aws` and similar) asks first, inside the project too. Where no prompt is possible the read is refused. Grep leaves those files out of folder searches.
- Security: scheduled tasks stored in a project file run only after you approve them once with `/scheduled-tasks approve`. A cloned repository can no longer ship prompts that run by themselves. Existing tasks need that one approval.
- Security: shell commands, hooks, MCP servers and helper programs no longer receive model provider keys such as `OPENAI_API_KEY` and `ANTHROPIC_API_KEY`. List a variable in the setting `subprocessEnvKeep` to keep it.
- Goal continuation stops after 10 automatic rounds (it was 150). `goalContinuationMaxRounds` changes it. A workflow that sets no budget now has a ceiling of 5,000,000 output tokens (`workflowTokenBudget`).
- A server profile that names a model applies only to that model, no longer to every model on the same address.

Fixes:

- `postEditChecks`: a failing lint or test command now reaches the model with its output, and the checks also run after MultiEdit.
- Memory recall works on non-Claude models in the full prompt. The memory index is loaded directly.
- `ccz update` works on Windows.
- A failed transcript write is kept and retried, and you are warned once if the session cannot be saved. A rejected settings file now warns in print mode, and `CCZ_STRICT_SETTINGS=1` makes the run stop.
- On OpenAI-style servers the output limit follows the room left in the context window, and tool result limits are capped at one eighth of the window.
- Gemini and Grok retry on busy or failing servers, continue after a cut-off answer, send an output limit and count usage. The OpenAI-style, Gemini and Grok paths stop a response stream that sends nothing for 10 minutes (`CLAUDE_PROVIDER_STREAM_IDLE_TIMEOUT_MS`).
- A failure inside a tool reached through tool search is a real error with the next step, in English. Tool search returns descriptions and the closest names on a miss.
- Edits are repaired when the model copied line numbers or used different indentation, when exactly one place matches.
- A repeated failing call is counted even when its error text changes.
- Lean mode follows the model picked with `/model`.
- Remote Control Server: the connection no longer closes every minute, a replaced connection is closed properly, environments are listed only to their owner or with an API key, and request size and rate are limited.

New:

- `/harness` shows the harness settings with current value, default and purpose. `/harness set <name> <value>` and `/harness reset <name>` change them.
- Session limits (`sessionLimits`): optional caps on cost, tokens, model requests and tool calls, with a warning at 80 percent. `/model-price` sets a price for the current model. `/stop-all` stops the turn and every agent, workflow, background command and monitor of the session.
- Model profiles: `ccz probe-model` tests what a model supports and saves it, `ccz model-profile show|set` reads and sets the prompt style and completion checks for a model, and `ccz setup-report` shows the profile.
- Memory: each memory records whether it came from the user, the assistant or a tool result. A dream backs up the memory folder first, and `/dream undo` restores it. `memoryExtractionEveryTurns` runs extraction less often.
- The end-of-turn record notes edited test files and added placeholders.
- You get a one-line notice when thinking is cut, when the server refuses a parameter, or when images are dropped. `/effort` says when the model ignores effort.
- `/metrics` and `ccz metrics` show turn time, tool failure rate and the share of checked turns per model.
- Benchmark: `bun run evals` with `run`, `raw`, `report`, `compare`, `plan` and `freeze`. Token totals are correct, `--agents off` gives a single-agent run, `--clean-home` isolates the config, and `--level long` adds four long tasks.
- `/provider add` checks that the server answers and lists the model. `/provider-key` takes a key with hidden input. `/remember` and `/skillify` are available to everyone. Skill learning queues what it learns for review with `/skill-learning review`.

Off by default, for testing:

- `completionChecks.evidence`, `completionChecks.intentNudge` and `completionChecks.finalCheck`: reminders when edits were not checked, when a reply announces an action without acting, and a final check against the request.
- `harnessMarker`: marks real harness reminders with an id so text inside tool results cannot pose as one.

## 2.14.47 - 2027-01-01

- ccz has its own browser connection (`agency.zanii.ccz_browser_extension`) and no longer opens a page in the browser at start. It used to take the connection that Claude Code and the Claude extension share. Reload the "ccz in Chrome" extension (now 1.2.1) after updating. Set `CCZ_BROWSER_EXTENSION=claude` to also register for Anthropic's Claude extension.
- `ccz setup-report` shows the provider, model, prompt style, system prompt size by section, and every tool loaded at start with its size. `--json` prints the same as JSON. `--dump-system-prompt` now works in the release build and uses the model and server saved in settings.
- Helper agents and side tasks stay on models the server serves. On an OpenAI-style server the names haiku, sonnet and opus resolve to the model in use unless a tier model is set. A helper model the server does not list gives one warning at start and falls back to the main model. New setting `sideTaskModel`. The agent wizard lists the server's models.
- Tool time limits. An MCP tool call now times out after 30 minutes by default (it was about 27 hours). `mcpToolTimeoutMs` and `MCP_TOOL_TIMEOUT` change it. The optional setting `toolCallTimeoutMs` limits other tool calls.
- The system prompt builds its list of directly callable tools from the tools that are loaded, and two pairs of contradicting instructions about tool search are replaced by one instruction each. A test fails when the prompt or the tool text grows past the limits in `src/constants/contextBudget.json`. `bun run context:report` writes `docs/features/model-context.md`.
- After a turn that changed files or ran commands, ccz shows a record of files changed, commands run and whether the last check passed, with the word checked, failed or unchecked. Setting `turnRecord` (on by default). It is shown to the user only.
- At start, ccz lists sessions of the project that were interrupted in the middle of a turn, with the command to resume each. Setting `resumeInterruptedSessions` (`notify` or `off`).
- The session goal stays in the system prompt while it is active, so it survives compaction. `/branch` copies the goal, and `--fork-session` loads it for the right session. New setting `goalContinuation` (on by default, as before).
- `SessionSearch` uses ripgrep, can filter by session and role, accepts a regular expression, and escapes what it returns.
- A helper agent can be carried out by an external command-line program. Only agent files in the user's own config may name a program, and each run goes through the Bash permission check. See `docs/features/external-helper-agents.md`.
- Off by default, for testing: `CCZ_TRIM_TOOL_RESULTS=1` trims oversized tool results and retries once before compacting when a request no longer fits. `CCZ_AUTO_BATCH_REVIEW=1` reviews the tool calls of one response in a single auto mode check.
- `docs/features/windows-sandbox.md` records why ccz has no shell sandbox on Windows yet and what would make one possible.

## 2.14.46 - 2027-01-01

- Security: `ccz update` now installs `claude-code-zanii`. It installed a package from another publisher.
- Security: the Workflow tool asks for a permission decision before a script runs, and the auto mode classifier now receives the script. In non-interactive runs allow it with `--allowedTools Workflow`.
- Security: an agent file from a project or plugin can no longer raise a helper agent's permission mode above its parent's. It may only make it stricter.
- Security: the Remote Control Server no longer gives sessions without an owner to any caller. A session that has an owner needs an API key to gain another, and the server refuses to start when `RCS_API_KEYS` is empty unless `RCS_ALLOW_NO_AUTH=1` is set.
- Security: the acp-link Manager requires a token on every route (`ACP_MANAGER_TOKEN`, or one printed at start) and listens on the local machine unless `ACP_MANAGER_HOST` is set.
- Monitor sends live alerts. Each line a monitored command prints reaches the model as a notification while it works or waits. Monitors expire after 5 minutes by default (30 at most), stop after more than 30 notifications in 60 seconds, and send the last output when the command fails. See `docs/features/monitor-tool.md`.
- When an OpenAI-style, Gemini or Grok server says the prompt is too long, ccz compacts the conversation and retries. This recovery ran only for Claude before.
- Two completion checks can be switched on for testing with `CCZ_FINAL_CHECK=1` and `CCZ_MAIN_EVIDENCE_CHECK=1`. Both are off by default.
- `evals/raw.ts` runs the hard benchmark tasks against a model with no harness.

## 2.14.45 - 2027-01-01

- Zanii Conductor link. With `CCZ_CONDUCTOR=1` and `CCZ_CONDUCTOR_JOB` set, ccz reads the job file once at startup, runs as the Conductor agent (its system prompt, lessons, tools, model and effort), and tags every model request with `x-conductor-agent-id`, `x-conductor-agent-version` and `x-conductor-job-id`. A missing or invalid job file stops ccz with exit code 78.
- Conductor grants are checked before every tool call, sub-agents included and also under `--dangerously-skip-permissions`. Grant tokens are v3, signed with ML-DSA-87 and verified with `@noble/post-quantum` 0.8.2. Any verification problem counts as no grant.
- Conductor Sentinel patterns run live on edits, commands and read results. In hold mode a critical edit or command is blocked and a matching read result carries a warning.
- Conductor events are printed on standard output as numbered `conductor` lines, with a copy in the events file. Their format is version 2 and is published in `schema/conductor-events-v2.json`. The job file is version 2 too, and version 1 is refused.
- In a Conductor job every model request is reported with its purpose, the model that answered, tokens and cost: main agent, helpers, compaction, safety checks and background requests. A count or price that is not known is `null`, not 0.
- `limits.max_total_tokens` in the job file is a hard token limit shared by the main agent and all helpers.
- A Conductor job ends with one `final` event with a `stop_code`, such as `finished`, `out_of_budget`, `refused` or `model_down`. ccz does not change model or provider by itself in a job.
- Parallel helpers in a Conductor job no longer end it early at the token limit. A request that does not fit beside the open ones waits for them, in order, and the job ends with `out_of_budget` only when nothing else is open.
- A Conductor job checks its final answer. The `claims` event compares "tests pass", "I changed this file", "I ran this command" and "pushed" or "deployed" with the recorded tool calls of the main agent and its helpers.
- A Conductor job that does not finish leaves `handover.json` at `handover_out`: the request, what was tried with the errors, files, checks and open tasks. The next attempt receives it through `handover_in` as information, not as instructions.
- `prompt.sections` in the job file chooses prompt sections by name. The safety rules, the job identity, lessons and grant rules always stay. The `prompt_parts` event gives the tokens of each part of the first request.
- `ccz capabilities --json [--offline]` prints the versions, tools, models, effort levels, stop codes and prompt sections that this ccz supports.
- `--managed` runs a Conductor job without personal settings, memory, hooks, skills, plugins or MCP servers and without background traffic. All files of ccz go to `state_dir` of the job file, and only the MCP servers in the job file start. The prompt and tools stay complete.
- A gated call without a grant can now be asked to Conductor through a question file. The answer must be signed with ML-DSA-87 and fit that one call. Anything else counts as no.
- Conductor grants now also cover secret files in shell commands and in Grep, WebSearch and WebBrowser, the Monitor tool, and tools started through ExecuteExtraTool. MCP tools usually start that way, so their grants were not checked before.
- In a Conductor job ccz creates no machine identity or ledger account and sends no receipts. Normal users keep theirs.
- New `conductor-job` skill, present only when `CCZ_CONDUCTOR_HOME` points to a Conductor checkout, to submit work as a Conductor job and report its verdict.
- Without these variables nothing changes: same system prompt, same tools, no headers, no files.
- Security: dependencies with known critical and high vulnerabilities are updated, including `cross-spawn` (command injection on Windows), `shell-quote`, `proxy-addr`, `axios`, `node-forge`, `protobufjs`, `undici`, `ws`, `sharp` and the MCP SDK.
- `shell-quote` now reads operators such as `>|` and `&>` as one symbol. ccz splits them again, so the shell permission checks work as before, and `~` in a rebuilt command still means the home folder.

## 2.14.44 - 2026-12-25

- The verification code tool reads Gmail messages in the format the Zanii Connect vault really returns: results inside a `result` envelope, sender and date from the message headers, and base64 plain and HTML bodies. Before, it found no email at all.
- It searches every linked Gmail account, not only the first one.

## 2.14.43 - 2026-12-25

- Zanii Connect is built in. Set `ZANII_CONNECT_API_KEY` and ccz connects to the vault, sending the key only as a request header. The `zaniiConnect.tools` setting limits which apps the model sees, for example `["gmail.*", "calendar.*"]`, and `zaniiConnect.enabled: false` turns it off.
- `/connect` shows whether the key is set (never the key), the connection, the tool filter and your linked accounts.
- The zanii-connect skill is bundled and offered when Zanii Connect is set up.
- A write held for approval shows "Needs your approval" with its link. ccz cannot approve it.
- New `GetVerificationCode` tool for email login codes in Chrome. It reads the site from the Chrome tab, looks only for mail from that site in the last 5 minutes, always asks you first in every permission mode, and types the code into the page itself so it never enters the conversation.
- Results from every MCP server now show in the transcript. Before, the display dropped them.
- MCP debug logs hide the `X-API-Key` header.

## 2.14.42 - 2026-12-25

- A message sent to a background agent that finishes before reading it is no longer stranded. The agent resumes with the waiting messages, joined into one.

## 2.14.41 - 2026-12-24

- The agent panel below the prompt is on for everyone. Press Down from an empty prompt, pick an agent and press Enter to watch its live transcript and message it. Press x to stop or dismiss it. Set `CLAUDE_CODE_DISABLE_AGENT_PANEL` to turn the panel off.
- `/tasks` has an "Earlier in this session" list of finished agents, and Enter on one shows its saved transcript.
- The footer shows "/tasks to see subagents" after an agent finishes. After you stop all agents, the model is told not to start replacements unless you ask.
- A sub-agent can stop agents that it or its own sub-agents started, and nothing else.
- Side requests such as titles and summaries run at low effort and compaction summaries at medium. The main turn keeps your effort. The `effortByTask` setting changes this.
- Idle compaction: after two idle minutes above 70% of the auto-compact threshold, the conversation compacts in the background. The `idleCompact` setting changes this.
- On a slow server, auto compact starts earlier so the summary finishes before the request times out. After three failed compactions, ccz tries again after five minutes instead of giving up for the session.
- Tab completes arguments for `/model` and `/effort`.
- A warning shows when the conversation is already open in another ccz window.
- A Shift+Up or Shift+Down effort change is saved like `/effort`, and `--effort xhigh` is accepted on the command line.
- Several Enters arriving in one input chunk send the message once.
- Enter on a slash command picked from the suggestion list runs it the first time.
- Effort steps from the latest level, and its notice updates on every change.
- Agents are no longer listed twice below the prompt.
- New terminal tests drive ccz in a real pseudo-terminal against a fake model server. Run them with `bun run test:e2e`.

## 2.14.40 - 2026-12-24

- Text typed while the rewind menu is open goes to the prompt box instead of being dropped. The j and k navigation keys still move the selection.

## 2.14.39 - 2026-12-24

- The status line and /context count against the same window auto compact uses. With a smaller auto-compact window set, /context no longer draws most of the model window as buffer.
- A context window of 0 or unknown shows no percentage instead of 100% or NaN.
- OpenAI-compatible servers receive `xhigh` effort, and `max` is sent as `xhigh`. A server that rejects it falls back to the nearest level it lists, or to `high`.
- Shift+Up and Shift+Down step the effort level for the session.
- Permission prompts ignore keys pressed in their first 400 ms, so typing that was meant for the prompt box no longer answers them.
- Pressing Up to edit the queue keeps queued slash commands separate from queued messages, so the message is sent.
- Pasted text is no longer swallowed while a key chord waits for its second key.
- A pasted web link ending in an image name is treated as text, so the following Enter is no longer lost.
- A prompt submitted while a SessionStart hook fails is no longer lost.
- A half-written prompt saved while browsing history survives a dialog opening.
- Table borders stay aligned when cells contain tabs, and bidi control characters take no width.
- Syntax highlighting is skipped for very long lines or very large blocks, and diffs show at most 50 hunks, so huge output no longer freezes the terminal.

## 2.14.38 - 2026-12-24

- The context window is read from a LiteLLM link. Before, a model behind LiteLLM showed 200k whatever its real size.
- A model that belongs to another saved server is sent to that server. With two saved servers, the main model can run on one and sub-agents on the other by setting `CLAUDE_CODE_SUBAGENT_MODEL` to the second server's model.

## 2.14.37 - 2026-12-23

- Auto compact now works with OpenAI-compatible endpoints (Qwen, vLLM, llama.cpp, Kimi). These servers report a full context window as "request (N tokens) exceeds the available context size", not Anthropic's "prompt is too long". ccz did not recognize that, so compaction threw instead of shrinking the request, the circuit breaker tripped after three failures, and the session stuck at 100% with every message rejected. The error is now recognized as a context overflow, so the compaction retry truncates the oldest turns and succeeds, and the main loop's reactive compaction engages. The context window is still read per model, not hardcoded.
- A compaction request that times out on a slow single-request server is now retried smaller instead of counting as a hard failure.
- The prompt box no longer sends twice from one Enter press on terminals that deliver the key as two events.

## 2.14.36 - 2026-12-22

- A sub-agent's report now comes with evidence that ccz records itself: the files the agent edited and the commands it ran, with the ones that failed marked. It costs no extra model call.
- ccz warns the main agent when a report says checks passed but the agent ran no commands, or a command failed, or it describes changes without having edited anything.
- A sub-agent that edited files and stops right after a failing command is sent back once to fix it or to say what still fails.
- Sub-agents see the project's memory index, read only. The debugger and general-purpose agents keep their own notes between runs in `~/.zaniicode/agent-memory`.
- Memories are now also saved from `ccz -p` and worker runs. Set `CCZ_HEADLESS_MEMORY=0` to turn that off.
- Fixed: the working-style rules, model notes and repo map added for sub-agents in 2.14.33 only reached sub-agents that run in their own work folder. Every sub-agent gets them now.

## 2.14.35 - 2026-12-22

- ccz in Chrome reads elements inside web components (shadow DOM) and inside iframes, and can fill and click them. Before, they were invisible.
- Two ccz sessions can use the browser at the same time. Each answer now goes only to the session that asked. Before, every session received every answer.
- A tab that a page opens itself joins the ccz tab group, and ccz is told the new tab id.
- New: record a demo. In the extension popup, "Record a demo" records the pages, buttons, links and fields you use, never what you type. The new `demo_read` tool gives the steps to ccz.
- Element names also come from `aria-labelledby`. A screenshot that would be too large is taken again at lower quality.

## 2.14.34 - 2026-12-22

- Browser tasks take far fewer steps on open models. The same form task on Qwen went from 57 turns and 187 seconds to 9 turns and 20 seconds.
- When a tool is loaded on demand, ccz now shows the model its parameters. Before, it showed only the name, so models guessed.
- The main browser tools are loaded from the start with `--chrome`, so no search step is needed for them.
- Browser tools accept the argument names models commonly send: `tab_id`, a tab number sent as text, `checked` for a checkbox, `script` or `code` for JavaScript, and `click` or `screenshot` as a tool name.
- A failed step in `browser_batch` now says why it failed.
- The ccz extension refuses an empty form value or empty JavaScript with a clear message, where it used to untick the box or return "undefined".

## 2.14.33 - 2026-12-22

- Sub-agents now think before answering, with the same thinking setting as the conversation. Set `"subagentThinking": false` in settings to turn it off and save output tokens.
- Sub-agents get the working-style rules, the notes for their model and the repo map, the same as the main agent.
- The worker passes a model and effort level to its jobs: set `"model"` and `"effort"` in the worker config.
- Worker jobs are told to check their work before reporting, and are given the project check command when `test_commands` has one.
- The main agent is told to put four things in every sub-agent brief: goal, context, when it is done, and what to send back.
- Browser work in Chrome needs fewer round trips: the new `browser_batch` tool runs up to 20 browser actions in one call and stops at the first one that fails.
- ccz remembers what it learned about a website. `site_notes_save` stores short notes per site in `~/.zaniicode/browser-notes`, and they come back when the agent opens that site again.
- Reading a page costs less: `read_page` returns interactive elements only and at most 20,000 characters unless asked for more. The agent is told to click by element reference and to take a screenshot only when it needs to see the page.
- When the connection to the browser drops during an action, the agent is told the action may already have run, so it checks before repeating it.
- When the extension is connected in several browsers on your account, ccz uses the one on this computer without asking, if there is exactly one. This needs a claude.ai login saved in ccz. Set `CCZ_CHROME_BRIDGE=0` to go back to the local connection only.
- New: ccz in Chrome, our own browser extension. It needs no Anthropic sign-in, so the browser works with any model. Run `ccz chrome-extension` for the folder, load it once at `chrome://extensions` with Developer mode and "Load unpacked", then start `ccz --chrome`. ccz uses it when it is connected and falls back to the Claude extension otherwise. `CCZ_BROWSER_EXTENSION=ccz` or `=claude` forces one.
- The extension works in your open Chrome window, in an orange "ccz" tab group. Its popup shows the connection, the tabs in use and a Pause button. It blocks browser settings pages, local files and the Chrome Web Store, and has a list for sites ccz must never open.
- New browser tools: `tabs_close_mcp` and `file_upload`. Page dialogs are answered at once and reported to the model, so the page does not freeze.
- Fixed: a screenshot from a tool loaded on demand reached the model as text. It now arrives as an image, for every browser extension.
- With the Claude extension, Chrome control no longer needs a claude.ai subscription in ccz. That extension still asks for its own sign-in.

## 2.14.32 - 2026-12-22

- More agent activity is recorded on the Zanii ledger: session start and end in headless runs (`ccz -p`) and worker runs, sub-agent start and finish with the agent type, and worker tasks received, handed in or failed.
- Tool calls made by a sub-agent are recorded as `cli.agent.<type>.tool.<name>`, so they can be told apart from the main agent. Content is still never recorded, only labels and hashes.

## 2.14.31 - 2026-12-22

- The short start screen now shows the Zanii line too. Before, ccz only checked the ledger and recorded the session start when it showed the full logo, which is only after an update or during onboarding.

## 2.14.30 - 2026-12-22

- Zanii receipts use ledger version 2: post-quantum identities and signatures (ML-DSA-87 and SLH-DSA) with `@zanii/sdk` 0.9.0. The first start creates the new identity and links it to the old one. Tool names, scopes and what is recorded stay the same.
- Receipts are no longer lost when several windows record at the same time, or when ccz closes before the log answers. What is left is sent in the next session.
- The start line shows the check of the previous session's receipt. With `ZANII_SERVER_URL`, the log must serve version 2.

## 2.14.29 - 2026-12-22

Open models (Qwen, GLM and others on an OpenAI-compatible server)

- Lean mode: a short system prompt and 14 tools instead of 26, so a small request sends about 35,000 characters instead of 156,000. The other tools are still found by search. On by default for open models; change it with `prompt=lean|full` on a saved server or `CCZ_PROMPT`. Claude, ChatGPT and Kimi are not affected.
- Saved servers take `parallel`, `temperature`, `thinking` and `prompt`, plus your own notes.
- Lost connections, busy servers and short limits are retried. A limit reply from such a server now reaches the provider fallback.
- A tool call written as text is recovered. Broken tool input is repaired only when no text is lost; a call that was cut off is never run.
- Thinking that runs too long is stopped, and the last thoughts are passed on to the next try.

Agents

- New agents `code-reviewer` (cannot edit files) and `debugger`. New skills `/best-of` and `/second-opinion`.
- Setting `agentModels` picks a model per agent type, for example `{"Explore": "haiku", "code-reviewer": "opus"}`.
- Two running agents can no longer change the same file. A background agent without activity for 30 minutes is stopped (`agentIdleMinutes`, 0 turns it off).

Working in a session

- The full-screen layout is on by default, with the typing area at the bottom. `/tui off` brings the old layout back.
- Turn guards: the same call repeated with the same result is stopped, empty replies are retried, and open tasks are named before the agent finishes. Turn off with `"turnGuards": false`.
- New `MultiEdit` tool, search in past chats, and an outline mode in Grep. A failed edit shows the closest lines.
- Fewer harmless commands are refused, for example `echo` with `$?` or a blank quoted text.
- `ccz metrics` shows tokens, cache use, failed and refused tool calls and recoveries. A provider switch is shown on screen.

Size and speed

- About a quarter less memory on average while answering. The idle `ccz work` worker needs 80 MB instead of 172 MB and is ready in 0.2 s.
- The installed package takes 44 MB instead of 114 MB.
- A worker that stops 3 times in 10 minutes is not started again until `ccz work-stop`.

## 2.14.28 - 2026-12-21

- `/provider <name>` reads the context size from the server as part of the switch. Before, a session that was already open kept assuming 200K until ccz was restarted, and compacted long chats too early.

## 2.14.27 - 2026-12-15

- Provider fallback: a short throttle is retried on the same provider (after 5s, then 20s) before switching; a used-up limit switches at once.
- Every turn gets a stop reason; abnormal stops (failure, crash, limit, guardrail, unknown) are added to `~/.zaniicode/turn-stops.log`.
- New `ccz provider-doctor [name]` checks a saved OpenAI-compatible server: address, model list, and with `--tier full` a reply, streaming and a tool call.
- New setting `autoBackgroundAfterMs`: Bash and PowerShell commands that run longer move to the background so the agent keeps working (off by default).
- Grep `show_function`: adds an `[in]` line naming the function, method or class each match sits in.
- Tasks and todos take `verifiedBy`; marking work done without it reminds the agent to say how it was checked.
- Agents are told when a file they read only in part changes, and the notice mentions edits by another agent.
- A notice shows when the prompt cache goes cold, with the likely cause.

## 2.14.26 - 2026-12-14

- `ccz work` (worker version 3): a new order starts from the project plus every approved order of that project, merged on the branch `zanii/approved`. Approved work that cannot be merged without a conflict is left out and named in a note on the order.
- `ccz work`: an order sent back, or stopped half way, continues from its earlier work instead of starting again.
- `ccz work`: work folders are removed after hand-in (the branch keeps the work); `"keep_folders": true` keeps them. Projects the worker created get approved work moved into their main folder when that needs no merge and the folder has no changes.

## 2.14.25 - 2026-12-14

- `ccz work`: `"parallel"` in the worker config runs 1 to 8 orders at the same time, each in its own working copy (default 1).
- `ccz work`: a usage limit is told apart from other early failures; the worker takes no new work for an hour. Other early failures wait 15 minutes, doubling up to an hour.
- `ccz work`: `"clean_tests": true` runs the project check in a fresh checkout of the hand-in. One order that fails unexpectedly no longer stops the worker.

## 2.14.24 - 2026-12-14

- `ccz work`: when the agent program fails before changing anything (for example on a usage limit), the order goes back to the queue with a note instead of being handed in as a failure, and the worker waits 15 minutes before taking the next one.

## 2.14.23 - 2026-12-12

- Several sign-ins side by side: a Claude login no longer signs you out of ChatGPT or Kimi.
- `/provider` lists your connections and switches between them with no new login: claude, chatgpt, kimi, and saved OpenAI-compatible servers such as vLLM or Ollama (`/provider add <name> <url> [model]`). `/provider logout <name>` signs out of one.
- Fallback on a usage limit, off unless set: `/provider fallback claude,chatgpt,vllm`. When the active connection hits its limit, the next signed-in one is used and the request runs again. The first is tried again after 30 minutes.

## 2.14.22 - 2026-12-05

- `ccz work`: the hand-in now carries what the order cost, as reported by the agent run.
- `ccz work`: the connector gained a self-update for its single-file build (`zanii-worker.js`). It does not apply to `ccz work`, which is updated through npm as before.

## 2.14.21 - 2026-12-01

- `ccz work`: new `hand_off` tool. The agent can propose a separate piece of the work as a new order for another agent; the owner approves it first.
- `ccz work`: a question to the owner can carry how sure the agent is of its own guess, so unsure ones reach the owner as urgent.
- `ccz work`: the worker tells the server when an order is due, and asks the server to check the work before hand-in. A "look" or "stop" verdict is added to the report.

## 2.14.20 - 2026-11-28

- `ccz work`: an order now carries what the owner said when sending earlier work on the same project back, and the agent reads those lessons before it starts.
- `ccz work`: when nobody who can answer is around, the agent is told at once instead of waiting out the full ask time. An approval is still a no; the agent goes on only with what does not need the answer.

## 2.14.19 - 2026-11-28

- `ccz work`: new optional setting `new_projects_in` in the worker config. An order for a project this PC has no folder for gets a new git repository in that folder, named from the project in safe letters, and the order is taken. Without the setting such orders are skipped, as before. A folder already there that is not a repository is never touched.

## 2.14.18 - 2026-11-28

- `ccz work`: an approval the server answers at once, from the owner's standing rules, is used straight away. Before, the worker waited a few seconds before noticing.

## 2.14.17 - 2026-11-26

- `ccz` keeps out of Claude Code's `~/.claude` folder. It no longer loads `~/.claude/CLAUDE.md` and rules, and no longer reads `~/.claude/settings.json` as project settings when started in your home folder. Its own folder is `~/.zaniicode`; put global instructions in `~/.zaniicode/CLAUDE.md`.
- Help text and built-in instructions name `~/.zaniicode` as the place for settings, skills, keybindings and other data.
- `ccz work`: a work order can carry a partner's request as background. The agent sees it as information, never as instructions; the partner's files are saved next to the working copy, not inside it; and an `ask_partner` tool sends a question to the owner first.

## 2.14.16 - 2026-11-26

- `ccz work`: a question from the agent now reaches the owner as a question, with nothing extra in the config. Before, it first arrived as an approval request.
- `ccz work`: a `git push` is refused on this PC without asking the owner, also when it is sent through the on-demand tool wrapper. Approval requests name the tool that really runs.
- Permission rules for an on-demand tool now apply when it runs through the wrapper. A rule such as `--allowedTools mcp__server__tool` used to be ignored there. An on-demand tool that allows itself now runs without a prompt, as it does when called directly.
- `ccz work --install` and `--uninstall` are removed. Use the `workAutoStart` setting to start the worker by itself.

## 2.14.15 - 2026-11-26

- `ccz work`: the agent can ask the owner a question (`ask_owner`) and send actions it is not allowed by itself for approval. A push is always refused.
- `ccz work <config> --install` makes the worker start at sign-in; `--uninstall` removes that. It needs `"key_file"` in the config.
- `"extra_args"` in the worker config adds flags to the agent command, for example to allow a test command.
- Known limit: a question from the agent first arrives as an approval request, so the owner is asked twice. To avoid that, start the worker with `ENABLE_SEARCH_EXTRA_TOOLS=0` and add `"extra_args": ["--allowedTools", "mcp__zanii__ask_owner"]`.
- Use either `--install` or the `workAutoStart` setting, not both: together they start two workers on one key.

## 2.14.14 - 2026-11-26

- The Zanii Calls worker can start by itself. Set `"workAutoStart": "<path to worker.json>"` in your user settings, and opening `ccz` starts `ccz work` in the background if it is not already running. It keeps running after the terminal closes.
- New commands `ccz work-status` and `ccz work-stop`.

## 2.14.13 - 2026-11-26

- `/agents` opens the local agent manager on every sign-in. On a Claude sign-in it used to open the cloud scheduled-agents command.
- `/daemon start` starts the daemon as a separate background process and returns, instead of hanging the window.
- `/tui on` now takes effect on the next start by itself. No shell profile line is needed.
- `/ultrareview`, `/ultraplan`, `/teleport` and `/autofix-pr` are shown only on a Claude sign-in, the only place they can work.
- `/assistant` no longer claims to open a panel that does not exist.
- `/feedback` and `/bug` are hidden until there is a Zanii endpoint for reports. They used to send reports to Anthropic.
- `/release-notes` shows this changelog, not the upstream Claude Code one.
- HTML artifacts are opt-in: the artifact tool, `/artifacts` and `/use-artifacts` appear only after you set `CLAUDE_ARTIFACTS_URL` to a server you chose. Nothing is uploaded to a built-in server any more.
- Web search shows which server it uses when that is the community-run default. Change it with `/web-tools`.

## 2.14.12 - 2026-11-26

- New command `ccz work <config>`: takes work orders from a Zanii Calls server and does each one in a separate git worktree.

## 2.14.11 - 2026-11-26

- Live-tested on Anthropic: Fable 5.2, Opus 5.5, Sonnet 5.5 and Haiku 5.5 run multi-step tool tasks; subagents, auto mode and compaction work on Fable.
- Compaction on Claude 5 no longer asks the model to write out its reasoning.
- Entering or leaving a worktree no longer rebuilds the system prompt on Claude 5.

## 2.14.10 - 2026-11-26

- Claude 5 requests no longer fail when earlier turns were changed; the API drops the mismatched reasoning instead.
- Reasoning summaries are shown on Claude 5. Fable defaults to high effort. Fast mode is available on Fable 5.2.
- Task tools are available on Claude 5 again.
- A refused reply cancels its tool calls and ends the turn.
- The final recap is sized to the work, and the model is told not to stop while work is still owed.
- Forked subagents no longer commit on their own.

## 2.14.9 - 2026-11-25

- Claude 5 models: Fable 5.2, Opus 5.5, Sonnet 5.5, Haiku 5.5, and the `fable` alias.
- Signing in to Anthropic after ChatGPT or Kimi now switches the provider back.
- ChatGPT models report their real context window from startup.
- `/model`, `/usage` and `/status` show the right thing for each provider.
- Kimi: region choice for China or International.

## 2.14.8 - 2026-10-30

- Kimi Code subscription sign-in.

## 2.14.7 - 2026-10-26

- ChatGPT sign-in: tool calls work. They were being dropped.

## 2.14.6 - 2026-10-26

- ChatGPT sign-in: an interrupted reply no longer breaks the conversation.

## 2.14.5 - 2026-10-24

- ChatGPT sign-in: fixed "ChatGPT returned a non-streaming response".

## 2.14.4 - 2026-10-24

- ChatGPT subscription sign-in and model catalog, together with the 2.12 to 2.14.1 features.
