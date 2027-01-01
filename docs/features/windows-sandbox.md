# Windows shell sandbox: design note

Status: not built. ccz has no shell sandbox on native Windows. This page records what was examined, what was measured on a real machine, and what work would make a real one possible.

The macOS and Linux sandbox is unchanged. It lives in `src/utils/sandbox/sandbox-adapter.ts` and `packages/builtin-tools/src/tools/BashTool/shouldUseSandbox.ts`.

## Verdict

A write boundary that keeps a command out of the rest of the disk can be built today with no administrator rights and no native code. It was measured and it holds.

It is still not a sound sandbox for ccz, so it was not shipped. The project folder itself holds files that ccz trusts and acts on outside the sandbox: `.claude/settings.json`, `.claude/settings.local.json`, `.claude/skills`, `.mcp.json` and the git configuration. ccz watches the settings files and reloads them while it runs. A confined command that may write anywhere in the project can write a permission rule or a git `core.fsmonitor` entry, and the next action ccz takes runs unconfined. The macOS and Linux sandbox blocks exactly these writes ("Always deny writes to settings.json files to prevent sandbox escape" in `sandbox-adapter.ts`). A Windows version that does not block them would look like a sandbox and not be one.

Blocking them on Windows needs standing changes to the access control lists of the user's project, placeholder files, and a port of the git protections. That is more than an experimental switch should do to a user's files without a tested undo command. See "Smallest work to make it real".

## What a sound design must do

1. Need no administrator rights.
2. Need no native binary that the project cannot build and sign today.
3. Confine writes to the project folder and a temporary folder for the whole process tree.
4. Fail closed. If confinement cannot be set up, the command does not run.
5. Leave no lasting change on the user's files without a cleanup path.
6. Protect the in-project files that ccz trusts, as the macOS and Linux sandbox does.

## Mechanisms examined

### Low integrity level (measured)

Windows gives every process an integrity level. A Low process cannot write to an object labelled Medium, and almost everything a user owns is Medium by default. Child processes inherit the level and cannot raise it.

A process can be started at Low with built-in tools only. Windows starts a program at the lower of the user's level and the label on the program file. So:

1. Copy `cmd.exe` to a private folder and run `icacls <copy> /setintegritylevel L`.
2. Run `icacls <project> /setintegritylevel "(OI)(CI)L"` so the project tree is writable from Low.
3. Start the shell through the copy.

Measured on Windows 11 Pro build 26300, in a scratch folder under the temporary folder:

| Test from the Low process tree | Result |
|---|---|
| `whoami /groups` in the launcher and in a PowerShell grandchild | Both show `S-1-16-4096` (Low) |
| Create a file inside the labelled folder | Allowed |
| Append to an existing file in a subfolder of it | Allowed |
| Create a file in a sibling folder | Access is denied |
| Create a file in the user profile folder | Access is denied |
| .NET file write outside, from the PowerShell grandchild | Denied |

This meets points 1 to 4. Limits found or known:

- Reads are not restricted. The command can read every file the user can read.
- The network is not restricted. A service on localhost that accepts commands is a way out.
- Any folder already labelled Low is writable, for example `%USERPROFILE%\AppData\LocalLow`.
- Labels are an NTFS feature. Writes to FAT or exFAT drives and to network shares are not blocked. WSL paths were not tested.
- The label on the project is a standing change. It is written to every file in the tree (slow on large trees), and from then on any other Low process of the same user can write there. Undo is `icacls <project> /setintegritylevel "(OI)(CI)M"`.
- `cmd.exe` limits a command line to 8191 characters, so the real command would have to travel in an environment variable.
- If the child shares the parent's console it may be able to feed input to it. This was not tested.

It fails point 6, and this was measured:

| Test from the Low process, project labelled Low, `.claude` and `.mcp.json` labelled Medium | Result |
|---|---|
| Overwrite `.claude\settings.json` | Denied |
| Delete `.mcp.json` | Allowed |
| Rename the `.claude` folder | Allowed |

Windows allows a delete or rename when the parent folder grants "delete child", and that check uses the parent's label, not the child's. So a Medium label alone does not protect a file inside a Low folder. The command renames `.claude` away and creates its own.

### Low integrity plus a deny entry (measured)

Adding `icacls <project> /deny "*S-1-1-0:(CI)(DC)"` removes the "delete child" right from the project folders. Measured with that entry in place:

| Test from the Low process | Result |
|---|---|
| Delete `.mcp.json` (Medium) | Denied |
| Rename `.claude` (Medium) | Denied |
| Create a file inside `.claude` | Denied |
| Delete and rename ordinary project files | Allowed |
| The user, at Medium, deletes `.mcp.json` and renames `.claude` | Still allowed |

This closes the hole for files that exist. It leaves these open:

- A trusted file that does not exist yet can be created. A project with no `.claude` folder, no `.mcp.json` or no `.git` gets one written by the command. Each would have to be created in advance, which puts new files in the user's project.
- `.git` must be Medium as a whole, because a command that can rename it can replace its configuration. Then `git add` and `git commit` fail inside the sandbox.
- Files that make the working folder look like a bare git repository (`HEAD`, `objects`, `refs`, `hooks`, `config`) must be removed after each command, as `sandbox-adapter.ts` does on Linux.
- The deny entry is a second standing change on every folder in the tree. The other project reports that it makes some "full control" opens of those folders fail for the user's own tools.

### Restricted token with a write-restricting identifier

This is what the other project uses (next section). It is stronger than labels alone because each allowed folder gets its own identity. It needs direct calls to the Windows API (`CreateRestrictedToken`, `SetTokenInformation`, `CreateProcessAsUser`, `SetNamedSecurityInfoW`). ccz is published to run on Node (`bin.ccz` is `dist/cli-node.js`), and Node has no way to call these without a native module. Fails point 2 today.

### AppContainer

Blocks reads and network as well as writes. It needs the same kind of Windows API calls, and many developer tools do not start inside one. Fails point 2, and is likely too strict for a shell.

### Job objects

A job object limits memory, processor time and process count, and can kill a whole tree. It does not restrict file access. Useful alongside a sandbox, not as one.

### PowerShell with inline C#

PowerShell can compile C# that calls the Windows API, so a restricted token is reachable with no shipped binary. It adds about a second to every command, fails where policy puts PowerShell in Constrained Language mode, and is hard to test. Not judged sound enough for security code.

## What deepseek-harness does

Source: `packages/sandbox/sandbox-windows-acl` in deepseek-ai/deepseek-harness (MIT licence). Read for information only. No code was copied.

- It duplicates the caller's token into a write-restricted token (`WRITE_RESTRICTED`) and lowers it to Low integrity. No administrator rights.
- It derives one identifier from the project path and one from a private temporary folder. Each folder gets, in one call: an allow entry for its identifier, a deny of "delete child" for Everyone, and a Low label. Windows then allows a write only where both the user and the identifier are allowed.
- The child runs inside a job object that kills the tree when the runner exits.
- Any failed Windows call stops the command. It never runs unrestricted.
- It calls the Windows API through `koffi`, a prebuilt native module.
- The entries on the project folder are left in place on purpose. Only the temporary folder is cleaned up. Its readme says plain `icacls` cannot remove its entries.
- Its own stated limits: reads, network and process visibility are not restricted. Hard links can expose a file outside the project. A standing Low label lets other Low processes write the project. The first grant walks the whole tree. Some PowerShell features (`whoami`, CIM cmdlets) fail inside.
- It ships a repair tool for projects whose access control lists end up wrong.
- Its readme does not say how it protects the harness's own settings files inside the project.

## Smallest work to make it real

1. Decide that standing access control changes on a user's project are acceptable, and build a tested undo command first (`ccz sandbox windows-reset <folder>`: set the label back to Medium and remove the deny entry).
2. Build the Low integrity launcher: a labelled copy of `cmd.exe`, the command passed in an environment variable, a private labelled temporary folder, and a check before the first command that the child really is Low (`S-1-16-4096` in `whoami /groups`). Refuse to run if any step fails.
3. Refuse project folders that must never be labelled Low: a drive root, the user profile or any folder above it, the Windows folder, and any folder that holds the ccz data folder.
4. Protect the trusted files: add the "delete child" deny, label `.claude`, `.mcp.json` and `.git` Medium, create the missing ones, and port the bare repository cleanup. Accept that git writes need an unsandboxed run.
5. Give the child its own console and test that it cannot feed input to ccz.
6. Acceptance tests on a real Windows machine: a confined command cannot create a file outside the project, can create one inside, and cannot change, delete, rename or create any trusted file.

For the stronger per-folder design, also ship a small signed helper executable that creates the restricted token and the job object. The project cannot build and sign one today.

Until then, on Windows use the permission prompts and auto mode, or run ccz inside WSL2, where the Linux sandbox works.
