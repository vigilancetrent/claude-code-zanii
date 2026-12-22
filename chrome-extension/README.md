# ccz in Chrome

A Chrome extension that lets `ccz` on this computer work in your browser. It works with any model and needs no Anthropic sign-in.

## Install

1. Run `ccz --chrome` once, so ccz registers itself with Chrome.
2. Open `chrome://extensions` and turn on Developer mode.
3. Click "Load unpacked" and choose this folder. `ccz chrome-extension` prints its path.
4. Start `ccz --chrome`.

The extension ID is always `nbeaolfmjgaomjlgfhjlngpajaofifkd`, so there is nothing to copy.

## What it can do

ccz works in the Chrome window you already have open, in tabs inside an orange "ccz" tab group. It can open and close tabs, open pages, read them, find elements, fill forms, attach files, click, type, scroll, take screenshots, run JavaScript, and read the console and network log. It can work in a tab that is in the background.

On a very wide window, ccz lays the page out 1366 pixels wide inside its tab, so screenshots stay readable. Page dialogs (alert, confirm, prompt) are answered at once so the page does not freeze, and ccz is told what the dialog said.

Chrome shows a "debugging this browser" bar while ccz is attached to a tab.

## Control

The popup shows whether ccz is connected and which tabs it can use. "Pause ccz" stops it at once and detaches it from every tab until you resume.

ccz cannot open browser settings pages, local files or the Chrome Web Store. Add sites it must never open in Settings.

Not supported: GIF recording, shortcuts and image upload from a screenshot.

## Where things live

| File | Job |
|---|---|
| `background.js` | Talks to ccz, runs each tool, controls tabs through the Chrome debugger |
| `page.js` | Runs inside the page: element list, find, form values, click targets |
| `keys.js` | Turns key names such as `ctrl+a` into key events |
| `popup.html`, `popup.js` | Status, tabs and the pause button |
| `options.html`, `options.js` | The block list |
| `ui.css` | Shared styles, light and dark |

Tests: `bun test tests/chrome-extension`.
