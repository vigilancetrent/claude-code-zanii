# ccz in Chrome

A Chrome extension that lets `ccz` on this computer work in your browser. It works with any model and needs no Anthropic sign-in.

## Install

1. Run `ccz --chrome` once, so ccz registers itself with Chrome.
2. Open `chrome://extensions` and turn on Developer mode.
3. Click "Load unpacked" and choose this folder. `ccz chrome-extension` prints its path.
4. Start `ccz --chrome`.

The extension ID is always `nbeaolfmjgaomjlgfhjlngpajaofifkd`, so there is nothing to copy.

ccz registers its own connection with the browser, named `agency.zanii.ccz_browser_extension`. It does not use or change the connection that Claude Code and the Claude extension share, so both tools can be installed on one computer. After you update ccz, reload this extension on `chrome://extensions` (or restart the browser) so it uses the files of the new version.

To make ccz also register itself for Anthropic's Claude extension, set `CCZ_BROWSER_EXTENSION=claude`. On a computer that also has Claude Code, the two tools then take that shared connection from each other, so leave it unset there.

## What it can do

ccz works in the Chrome window you already have open, in tabs inside an orange "ccz" tab group. It can open and close tabs, open pages, read them, find elements, fill forms, attach files, click, type, scroll, take screenshots, run JavaScript, and read the console and network log. It can work in a tab that is in the background.

On a very wide window, ccz lays the page out 1366 pixels wide inside its tab, so screenshots stay readable. Page dialogs (alert, confirm, prompt) are answered at once so the page does not freeze, and ccz is told what the dialog said.

Chrome shows a "debugging this browser" bar while ccz is attached to a tab.

It reads elements inside web components (shadow DOM) and inside iframes. An element in an iframe has a ref such as `f12_ref_3`. A tab that a page opens itself joins the ccz group, and ccz is told its id.

## Teach ccz

"Record a demo" in the popup records what you do in the current tab: the pages you open and the buttons, links and fields you use. What you type is never recorded, and page addresses are kept without the part after `?` or `#`. Then tell ccz to read your demo, and it can repeat the steps and keep notes for that site.

## Control

The popup shows whether ccz is connected and which tabs it can use. "Pause ccz" stops it at once and detaches it from every tab until you resume.

ccz cannot open browser settings pages, local files or the Chrome Web Store. Add sites it must never open in Settings.

Not supported: GIF recording, shortcuts and image upload from a screenshot.

## Where things live

```
chrome-extension/
  manifest.json      what Chrome loads: permissions, entry files, icons
  background/        the service worker: talks to ccz and controls tabs
  page/              code that runs inside web pages
  lib/               small helpers with no Chrome calls
  popup/             the window behind the toolbar icon
  options/           the settings page
  shared/            styles used by the popup and the settings page
  icons/
```

| File | Job |
|---|---|
| `background/main.js` | Entry file. Starts everything and registers Chrome listeners. Start reading here |
| `background/config.js` | Every limit, timeout and fixed name in one place |
| `background/host.js` | The connection to ccz: receives a tool request, sends the answer back |
| `background/tools.js` | The list of tools and which function runs each one. Add a new tool here |
| `background/tabs.js` | The "ccz" tab group, which sites are allowed, tabs a page opens |
| `background/debugger.js` | Attaches to a tab, sends debugger commands, keeps console and network logs, answers dialogs |
| `background/navigation.js` | Opening a page and waiting for it to load |
| `background/computer.js` | Mouse, keyboard, scroll and wait |
| `background/screenshot.js` | Screenshots and the size of the visible area |
| `background/frames.js` | Runs page code in every frame and routes a ref to its frame |
| `background/script.js` | Runs JavaScript in the page |
| `background/upload.js` | Attaches local files to a file input |
| `background/demo.js` | Stores the steps of a recorded demo |
| `background/control.js` | Pause, status and messages from the popup |
| `background/result.js` | Builds a tool result and attaches notes for a tab |
| `page/agent.js` | Runs inside the page: element list, find, form values, click targets |
| `page/recorder.js` | Runs inside the page while a demo is recorded |
| `lib/keys.js` | Turns key names such as `ctrl+a` into key events |
| `lib/address.js` | Cuts a page address down to site and path |

## Rules for changes

- Code in `page/` is copied into the web page by Chrome, so each exported function must be self-contained. It cannot use imports or anything defined outside the function.
- No file or folder name may start with `_`. Chrome refuses to load the extension. Tests live in `tests/chrome-extension/` at the repo root for that reason.
- After any change, reload the extension at `chrome://extensions`. Chrome does not pick up changes by itself.
- A new tool needs three things: a function, an entry in `TOOLS` in `background/tools.js`, and a definition in `packages/@ant/claude-for-chrome-mcp/src/browserTools.ts` so ccz offers it to the model.

## Tests

`bun test tests/chrome-extension` checks that every module loads, the key handling and the frame refs. Page reading and clicking need a real browser: run a task with `ccz --chrome` on a local page.
