const NAMED_KEYS = {
  enter: ['Enter', 'Enter', 13],
  return: ['Enter', 'Enter', 13],
  tab: ['Tab', 'Tab', 9],
  escape: ['Escape', 'Escape', 27],
  esc: ['Escape', 'Escape', 27],
  backspace: ['Backspace', 'Backspace', 8],
  delete: ['Delete', 'Delete', 46],
  space: [' ', 'Space', 32],
  arrowup: ['ArrowUp', 'ArrowUp', 38],
  arrowdown: ['ArrowDown', 'ArrowDown', 40],
  arrowleft: ['ArrowLeft', 'ArrowLeft', 37],
  arrowright: ['ArrowRight', 'ArrowRight', 39],
  up: ['ArrowUp', 'ArrowUp', 38],
  down: ['ArrowDown', 'ArrowDown', 40],
  left: ['ArrowLeft', 'ArrowLeft', 37],
  right: ['ArrowRight', 'ArrowRight', 39],
  home: ['Home', 'Home', 36],
  end: ['End', 'End', 35],
  pageup: ['PageUp', 'PageUp', 33],
  pagedown: ['PageDown', 'PageDown', 34],
}

const MODIFIER_BITS = {
  alt: 1,
  option: 1,
  ctrl: 2,
  control: 2,
  meta: 4,
  cmd: 4,
  command: 4,
  win: 4,
  shift: 8,
}

const MAX_REPEAT = 100

function keyOf(name) {
  const lower = name.toLowerCase()
  if (NAMED_KEYS[lower]) return NAMED_KEYS[lower]
  const functionKey = /^f([1-9]|1[0-2])$/.exec(lower)
  if (functionKey)
    return [
      name.toUpperCase(),
      name.toUpperCase(),
      111 + Number(functionKey[1]),
    ]
  if (name.length !== 1) throw new Error(`Unknown key: ${name}`)
  const upper = name.toUpperCase()
  const code = /[A-Z]/.test(upper)
    ? `Key${upper}`
    : /[0-9]/.test(upper)
      ? `Digit${upper}`
      : ''
  return [name, code, upper.charCodeAt(0)]
}

export function parseChord(chord) {
  const parts = chord.split('+').filter(Boolean)
  if (parts.length === 0) throw new Error('No key given')
  const keyName = chord.endsWith('+') ? '+' : parts.pop()
  let modifiers = 0
  for (const part of parts) {
    const bit = MODIFIER_BITS[part.toLowerCase()]
    if (!bit) throw new Error(`Unknown modifier: ${part}`)
    modifiers |= bit
  }
  const [key, code, keyCode] = keyOf(keyName)
  return { key, code, keyCode, modifiers }
}

export async function pressKeys(text, repeat, send) {
  const chords = text.trim().split(/\s+/).map(parseChord)
  const times = Math.min(Math.max(Number(repeat) || 1, 1), MAX_REPEAT)
  for (let round = 0; round < times; round++) {
    for (const { key, code, keyCode, modifiers } of chords) {
      const event = {
        key,
        code,
        modifiers,
        windowsVirtualKeyCode: keyCode,
        nativeVirtualKeyCode: keyCode,
      }
      const typesText = modifiers === 0 || modifiers === MODIFIER_BITS.shift
      const text =
        key.length === 1 && typesText ? key : key === 'Enter' ? '\r' : undefined
      await send({
        type: text === undefined ? 'rawKeyDown' : 'keyDown',
        ...event,
        ...(text === undefined ? {} : { text }),
      })
      await send({ type: 'keyUp', ...event })
    }
  }
}
