# ccz in Chrome

A Chrome extension that lets `ccz` on this computer work in your browser. It works with any model and needs no Anthropic sign-in.

## Install

1. Run `ccz --chrome` once, so ccz registers itself with Chrome.
2. Open `chrome://extensions` and turn on Developer mode.
3. Click "Load unpacked" and choose this folder. `ccz chrome-extension` prints its path.
4. Start `ccz --chrome`.

The extension ID is always `nbeaolfmjgaomjlgfhjlngpajaofifkd`, so there is nothing to copy.

## What it can do

ccz opens its own browser window and works only in tabs inside the orange "ccz" tab group there. It can open pages, read them, find elements, fill forms, click, type, scroll, take screenshots, run JavaScript, and read the console and network log. Chrome shows a "debugging this browser" bar while ccz is attached to a tab.

It cannot open browser settings pages, local files or the Chrome Web Store. Add sites it must never open on the extension's options page.

Not supported: GIF recording, shortcuts and image upload.

## Where things live

| File | Job |
|---|---|
| `background.js` | Talks to ccz, runs each tool, controls tabs through the Chrome debugger |
| `page.js` | Runs inside the page: element list, find, form values, click targets |
| `keys.js` | Turns key names such as `ctrl+a` into key events |
| `options.html`, `options.js` | The block list |

Tests: `bun test tests/chrome-extension`.
