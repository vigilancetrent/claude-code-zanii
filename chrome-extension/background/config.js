export const HOST_NAME = 'com.anthropic.claude_code_browser_extension'
export const RECONNECT_MS = 2000
export const KEEPALIVE_MINUTES = 0.4

export const GROUP_TITLE = 'ccz'
export const GROUP_COLOR = 'orange'
export const BLOCKED_SCHEMES =
  /^(chrome|chrome-extension|edge|brave|devtools|file|view-source|javascript|data):/i
export const BLOCKED_HOSTS = ['chromewebstore.google.com', 'chrome.google.com']

export const MAX_LOG_ENTRIES = 500
export const MAX_DEMO_STEPS = 200
export const MAX_TEXT_CHARS = 50_000
export const MAX_SCRIPT_RESULT_CHARS = 20_000
export const DEFAULT_READ_CHARS = 20_000
export const DEFAULT_READ_DEPTH = 15

export const MAX_WAIT_SECONDS = 30
export const NAVIGATION_TIMEOUT_MS = 30_000
export const CLICK_SETTLE_MS = 250
export const SCROLL_STEP_PX = 100

export const SCREENSHOT_QUALITY = 60
export const LOW_SCREENSHOT_QUALITY = 30
export const MAX_SCREENSHOT_BASE64_CHARS = 450_000
export const MAX_SCREENSHOT_WIDTH = 1568
export const EMULATED_WIDTH = 1366
export const EMULATED_HEIGHT = 900

export const PAUSED_MESSAGE =
  'The user paused ccz in the browser extension. Ask them to resume it from the extension popup.'
export const UNSUPPORTED_TOOLS = new Set([
  'gif_creator',
  'shortcuts_list',
  'shortcuts_execute',
  'upload_image',
])
