# Terminal display switches

These switches change how ccz draws to the terminal, reads two keys and scrolls in full-screen mode. Every one is off or neutral until you set it, so ccz behaves as before when none is set.

## Environment variables

Set these before you start ccz. In PowerShell: `$env:NAME = "1"; ccz`.

| Variable | Not set | What it does when set |
| :- | :- | :- |
| `CLAUDE_CODE_ALT_SCREEN_FULL_REPAINT=1` | Only changed cells are written | Full-screen mode clears and rewrites every cell on every frame |
| `CLAUDE_CODE_FORCE_SYNC_OUTPUT=1` | Support is detected from the terminal name | Synchronized output (DEC mode 2026) is always used, also inside tmux |
| `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1` | The saved `/tui` choice and `CLAUDE_CODE_NO_FLICKER` decide | The classic renderer is used, whatever is saved and whatever `CLAUDE_CODE_NO_FLICKER` says |
| `CLAUDE_CODE_BS_AS_CTRL_BACKSPACE=1` | `^H` erases one character | `^H` is read as Ctrl+Backspace and erases the previous word |
| `CLAUDE_CODE_SCROLL_SPEED=<number>` | The saved `scrollSpeed`, or 1 | Rows moved per wheel event, above 0 and up to 20, fractions allowed |

### Stale or misplaced text in Windows Terminal

Full-screen mode writes only the cells that changed. Windows Terminal and other ConPTY hosts can merge these writes wrongly and leave pieces of old output on screen until the window is resized. Set `CLAUDE_CODE_ALT_SCREEN_FULL_REPAINT=1` to rewrite the whole screen on each frame.

The repaint sends more bytes per frame. In a terminal without synchronized output it can flicker. Windows Terminal supports synchronized output, so the clear and the repaint appear as one step. The hardware scroll shortcut is not used while this switch is on.

### Backspace and Ctrl+Backspace

ccz reads both `^H` (byte 0x08) and DEL (byte 0x7f) as a plain Backspace on every system. A terminal that sends `^H` for Backspace therefore never deletes a whole word in ccz, and `CLAUDE_CODE_BS_AS_CTRL_BACKSPACE=0` changes nothing.

Windows Terminal sends DEL for Backspace and `^H` for Ctrl+Backspace. Set `CLAUDE_CODE_BS_AS_CTRL_BACKSPACE=1` to make Ctrl+Backspace delete the previous word there. Ctrl+H sends the same byte, so it deletes a word too. The switch is ignored when `TERM_PROGRAM` is `mintty` or `TERM` is `cygwin`, because those terminals send `^H` for plain Backspace.

## Settings

These go in `settings.json` and are listed in `/harness`.

| Setting | Not set | What it does |
| :- | :- | :- |
| `autoScrollEnabled` | `true` | When `false`, a full-screen view that you scrolled up stays paused after you send a message or scroll back to the bottom. Ctrl+End and the jump button still resume following |
| `scrollSpeed` | `1` | Rows moved per wheel event, above 0 and up to 20. `CLAUDE_CODE_SCROLL_SPEED` overrides it |
| `wheelScrollAccelerationEnabled` | `true` | When `false`, each wheel event moves `scrollSpeed` rows, however fast you spin |
| `maxProseWidth` | full width | Response text wraps at this many columns (20 or more). Tables keep the full width. Code blocks in the same text wrap at the same width |

```json
{
  "autoScrollEnabled": false,
  "scrollSpeed": 3,
  "wheelScrollAccelerationEnabled": false,
  "maxProseWidth": 100
}
```

Auto-scroll is also in `/config` as **Auto-scroll**.

## /scroll-speed

`/scroll-speed` shows the current speed. `/scroll-speed 3` saves `scrollSpeed` to your user settings and applies it to the next wheel event. `/scroll-speed reset` removes the saved value. There is no dialog with a live preview.

## selection:clear

The action `selection:clear` clears the text selection in full-screen mode. It has no key by default. Bind it in the `Scroll` context of your keybindings file:

```json
{ "context": "Scroll", "bindings": { "ctrl+g": "selection:clear" } }
```

## Where the code lives

- Full repaint: `packages/@ant/ink/src/core/fullRepaint.ts`, called from `ink.tsx`. The switch is read next to the legacy console switches in `legacyConsole.ts`.
- Synchronized output: `isSynchronizedOutputSupported` in `packages/@ant/ink/src/core/terminal.ts`.
- `^H` handling: `isControlHReadAsCtrlBackspace` in `packages/@ant/ink/src/core/parse-keypress.ts`.
- Renderer choice: `isFullscreenEnvEnabled` in `src/utils/fullscreen.ts`.
- Scroll settings: `src/utils/fullscreenScroll.ts`, used by `src/components/ScrollKeybindingHandler.tsx`, `src/screens/REPL.tsx` and the `ScrollBox` in `src/components/FullscreenLayout.tsx`.
- Prose width: `src/components/Markdown.tsx`.
- Command: `src/commands/scroll-speed/`.
