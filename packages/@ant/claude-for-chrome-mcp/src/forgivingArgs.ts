type Args = Record<string, unknown>

const TAB_ID_ALIASES = ['tab_id', 'tabid', 'tab']
const SCRIPT_ALIASES = ['script', 'code', 'expression', 'javascript', 'js']
const QUERY_ALIASES = ['text', 'q', 'search']
const COMPUTER_SHORTCUTS = new Set([
  'left_click',
  'right_click',
  'double_click',
  'triple_click',
  'hover',
  'type',
  'key',
  'scroll',
  'scroll_to',
  'screenshot',
  'wait',
  'zoom',
  'left_click_drag',
])

function firstDefined(args: Args, names: string[]): unknown {
  return names.map(name => args[name]).find(value => value !== undefined)
}

function withTabId(args: Args): Args {
  const raw = args.tabId ?? firstDefined(args, TAB_ID_ALIASES)
  if (raw === undefined) return args
  const isNumeric = typeof raw === 'string' && /^\d+$/.test(raw)
  const { tab_id: _tabId, tabid: _tabid, tab: _tab, ...rest } = args
  return { ...rest, tabId: isNumeric ? Number(raw) : raw }
}

function withToolAliases(name: string, args: Args): Args {
  if (name === 'form_input' && args.value === undefined)
    return { ...args, value: args.checked ?? args.text }
  if (name === 'javascript_tool')
    return {
      action: 'javascript_exec',
      ...args,
      text: args.text ?? firstDefined(args, SCRIPT_ALIASES),
    }
  if (name === 'find' && args.query === undefined)
    return { ...args, query: firstDefined(args, QUERY_ALIASES) }
  if (name === 'computer' && args.coordinate === undefined) {
    const point = args.coordinates ?? args.position
    if (point !== undefined) return { ...args, coordinate: point }
    if (typeof args.x === 'number' && typeof args.y === 'number')
      return { ...args, coordinate: [args.x, args.y] }
  }
  return args
}

export function forgivingCall(
  name: string,
  args: Args,
): { name: string; args: Args } {
  const isShortcut = name === 'click' || COMPUTER_SHORTCUTS.has(name)
  const realName = isShortcut ? 'computer' : name
  const realArgs = isShortcut
    ? { ...args, action: name === 'click' ? 'left_click' : name }
    : args
  return {
    name: realName,
    args: withToolAliases(realName, withTabId(realArgs)),
  }
}
