# Keybindings file and status line input

A `keybindings.json` file or a status line script written for Claude Code also works in ccz. Nothing changes for a user who has neither.

## Keybindings file

The file is `keybindings.json` in the ccz config folder. `/keybindings` creates it.

### Action names

ccz accepts the documented action names. Where ccz uses another name for the same behaviour, the documented name is mapped when the file is loaded.

| Name in the file | ccz action |
| --- | --- |
| `chat:increaseEffort` | `chat:effortUp` |
| `chat:decreaseEffort` | `chat:effortDown` |
| `effortSlider:increaseEffort` | `effortPanel:increase` |
| `effortSlider:decreaseEffort` | `effortPanel:decrease` |
| context `EffortSlider` | context `EffortPanel` |

`command:<name>` runs a slash command, for example `"meta+g": "command:compact"`. It must be in the `Chat` context.

These documented actions have no ccz behaviour yet. A binding to one of them is skipped with a warning: `chat:clearInput`, `chat:clearScreen`, `chat:queueSubmit`, `chat:sendNow`, `select:pageUp`, `select:pageDown`, `select:first`, `select:last`, `modelPicker:thisSessionOnly`, `effortSlider:thisSessionOnly`, `selection:extendLeft`, `selection:extendRight`, `selection:extendUp`, `selection:extendDown`, `selection:extendLineStart`, `selection:extendLineEnd`.

### Warnings

Each problem is written to the debug log (`--debug`) and shown by `/doctor`.

- Invalid JSON. The defaults are used.
- A misspelled modifier, for example `ctl+k`. The binding is ignored.
- A space next to `+`, for example `ctrl + k`. The binding is ignored.
- An unknown context name.
- An unknown action name. The binding is skipped and the default stays.
- A shortcut that is reserved by ccz, the terminal or the operating system.
- The same key twice in one context.

### Keys

Set an action to `null` to unbind a default. These key names are accepted: `control`, `opt`, `option`, `command`, `super`, `win`, `esc`, `return`. A chord is two or more steps separated by a space, for example `ctrl+x ctrl+e`. Each step of a chord must follow the previous one within 3 seconds.

### vimInsertModeRemaps

In vim mode, this setting maps a two-key sequence typed in INSERT mode to Escape.

```json
{ "vimInsertModeRemaps": { "jj": "escape" } }
```

The second key must follow the first within 1 second. The first key is removed from the input.

## Status line input

The status line command receives these extra fields on stdin. A field is absent when it does not apply.

| Field | Meaning |
| --- | --- |
| `thinking.enabled` | Thinking is on for the session. |
| `fast_mode` | Fast mode is on. Absent when fast mode is switched off by `CLAUDE_CODE_DISABLE_FAST_MODE`. |
| `prompt_id` | Id of the current prompt. Absent before the first user input. |
| `workspace.git_worktree` | Worktree name, inside a linked git worktree. |
| `workspace.repo.host`, `owner`, `name` | Parsed from the `origin` remote. For nested GitLab groups `owner` is the full group path. |
| `prompt_cache.warm` | The prompt cache has not expired yet. |
| `prompt_cache.caching_observed` | The last response reported cache tokens. |
| `prompt_cache.expires_at` | Epoch seconds, or `null`. ccz assumes a one hour cache lifetime from the last response. |
| `prompt_cache.hit_ratio` | Share of input tokens read from cache in the last response, 0 to 1, or `null`. |
| `pr.number`, `pr.url`, `pr.review_state` | Open pull request of the current branch. |

`prompt_cache.requests` and `prompt_cache.misses` are not sent, because ccz does not count them.

`pr` comes from the lookup that the footer pull request badge already runs with `gh` once a minute. The status line does not make a network call. `pr` is absent when the badge is off or `gh` is missing.

The git remote is read once per directory and kept for the session.

The command also runs again when a rate limit window reaches `resets_at` and when a warm prompt cache reaches `expires_at`.

`statusLine.hideVimModeIndicator: true` hides the built-in `-- INSERT --` text, for a script that prints `vim.mode` itself.

## Where the code lives

- `src/keybindings/upstreamCompat.ts`: alias tables, known actions, key checks.
- `src/keybindings/validate.ts`, `src/keybindings/loadUserBindings.ts`: warnings and loading.
- `src/vim/insertModeRemaps.ts`, `src/hooks/useVimInput.ts`: INSERT mode remaps.
- `src/utils/statusLine/inputFields.ts`: remote parsing, prompt cache mapping, timer delays.
- `src/utils/statusLine/workspaceGit.ts`: worktree name and repo, cached per directory.
- `src/components/StatusLine.tsx`, `src/types/statusLine.ts`: the input and the timers.
