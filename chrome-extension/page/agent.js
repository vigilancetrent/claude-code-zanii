export function pageAgent(command, payload) {
  const INTERACTIVE_ROLES = [
    'button',
    'link',
    'tab',
    'menuitem',
    'checkbox',
    'radio',
    'switch',
    'option',
    'combobox',
    'textbox',
    'searchbox',
    'slider',
  ]
  const INTERACTIVE_SELECTOR = `a[href], button, input, select, textarea, summary, [contenteditable=""], [contenteditable="true"], [onclick], [tabindex]:not([tabindex="-1"]), ${INTERACTIVE_ROLES.map(role => `[role="${role}"]`).join(', ')}`
  const SKIPPED_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEMPLATE',
    'SVG',
    'PATH',
    'HEAD',
    'META',
    'LINK',
  ])
  const TAG_ROLES = {
    A: 'link',
    BUTTON: 'button',
    SELECT: 'combobox',
    TEXTAREA: 'textbox',
    IMG: 'image',
    H1: 'heading',
    H2: 'heading',
    H3: 'heading',
    H4: 'heading',
    H5: 'heading',
    H6: 'heading',
    NAV: 'navigation',
    MAIN: 'main',
    FORM: 'form',
    TABLE: 'table',
    LI: 'listitem',
    SUMMARY: 'button',
    LABEL: 'label',
  }
  const INPUT_ROLES = {
    checkbox: 'checkbox',
    radio: 'radio',
    submit: 'button',
    button: 'button',
    range: 'slider',
    search: 'searchbox',
  }
  const MAX_NAME_CHARS = 100
  const MAX_FIND_RESULTS = 20
  const CHECKED_VALUES = new Set(['true', 'on', 'checked', 'yes', '1'])
  const MAX_SCREENSHOT_WIDTH = 1568
  const isTopFrame = window === window.top
  const screenshotScale = Math.min(1, MAX_SCREENSHOT_WIDTH / innerWidth)

  const registry = (window.__cczRefs ??= {
    byRef: new Map(),
    byElement: new WeakMap(),
    next: 1,
  })

  function refOf(element) {
    const known = registry.byElement.get(element)
    if (known) return known
    const ref = `ref_${registry.next++}`
    registry.byElement.set(element, ref)
    registry.byRef.set(ref, new WeakRef(element))
    return ref
  }

  function elementOf(ref) {
    const element = registry.byRef.get(ref)?.deref()
    if (!element?.isConnected)
      throw new Error(
        `${ref} is no longer on the page. Read the page again to get fresh refs.`,
      )
    return element
  }

  function isHidden(element) {
    if (element.getAttribute('aria-hidden') === 'true') return true
    const style = getComputedStyle(element)
    return style.display === 'none' || style.visibility === 'hidden'
  }

  function roleOf(element) {
    const explicit = element.getAttribute('role')
    if (explicit) return explicit
    if (element.tagName === 'INPUT')
      return INPUT_ROLES[element.type] ?? 'textbox'
    return TAG_ROLES[element.tagName] ?? ''
  }

  function clip(value) {
    const flat = String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
    return flat.length > MAX_NAME_CHARS
      ? `${flat.slice(0, MAX_NAME_CHARS)}...`
      : flat
  }

  function ownText(element) {
    return [...element.childNodes]
      .filter(node => node.nodeType === Node.TEXT_NODE)
      .map(node => node.textContent)
      .join(' ')
  }

  function childrenOf(element) {
    return element.shadowRoot
      ? [...element.shadowRoot.children, ...element.children]
      : [...element.children]
  }

  function allElements(root, found = []) {
    for (const child of childrenOf(root)) {
      found.push(child)
      allElements(child, found)
    }
    return found
  }

  function labelledByText(element) {
    const ids = element.getAttribute('aria-labelledby')
    if (!ids) return ''
    const scope = element.getRootNode()
    return ids
      .split(/\s+/)
      .map(id => scope.getElementById?.(id)?.innerText ?? '')
      .join(' ')
      .trim()
  }

  function nameOf(element, isInteractive) {
    const labelled =
      element.getAttribute('aria-label') ||
      labelledByText(element) ||
      element.getAttribute('alt') ||
      element.getAttribute('title') ||
      element.getAttribute('placeholder')
    if (labelled) return clip(labelled)
    const label = element.labels?.[0]?.innerText
    if (label) return clip(label)
    return clip(
      isInteractive ? element.innerText || element.value : ownText(element),
    )
  }

  function stateOf(element) {
    const parts = []
    if (element.tagName === 'A' && element.href)
      parts.push(`href=${element.href}`)
    if (
      element.tagName === 'INPUT' &&
      element.type !== 'password' &&
      element.value
    )
      parts.push(`value="${clip(element.value)}"`)
    if (element.tagName === 'INPUT') parts.push(`type=${element.type}`)
    if (element.checked) parts.push('checked')
    if (element.disabled) parts.push('disabled')
    if (element.getAttribute('aria-expanded'))
      parts.push(`expanded=${element.getAttribute('aria-expanded')}`)
    if (element.tagName === 'SELECT')
      parts.push(
        `options=[${[...element.options].map(option => `${option.selected ? '*' : ''}"${clip(option.text)}"`).join(', ')}]`,
      )
    return parts.join(' ')
  }

  function lineOf(element, isInteractive) {
    const role = roleOf(element) || element.tagName.toLowerCase()
    const name = nameOf(element, isInteractive)
    return `${role} "${name}" [${refOf(element)}] ${stateOf(element)}`.trimEnd()
  }

  function read({ filter, depth, refId, maxChars }) {
    const lines = []
    const root = refId ? elementOf(refId) : document.body
    const walk = (element, level) => {
      if (SKIPPED_TAGS.has(element.tagName.toUpperCase()) || isHidden(element))
        return
      const isInteractive = element.matches(INTERACTIVE_SELECTOR)
      const isShown =
        isInteractive ||
        (filter === 'all' && (roleOf(element) || ownText(element).trim()))
      if (isShown)
        lines.push(
          `${'  '.repeat(Math.min(level, 10))}${lineOf(element, isInteractive)}`,
        )
      if (level >= depth) return
      for (const child of childrenOf(element))
        walk(child, isShown ? level + 1 : level)
    }
    walk(root, 0)
    const body = lines.join('\n')
    if (body.length > maxChars)
      throw new Error(
        `The page tree is ${body.length} characters, over the limit of ${maxChars}. Use filter "interactive", a smaller depth, or ref_id to read one part.`,
      )
    if (!isTopFrame) return body
    return `${body || 'No matching elements.'}\n\nViewport: ${Math.round(innerWidth * screenshotScale)}x${Math.round(innerHeight * screenshotScale)}`
  }

  function find(query) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const matches = []
    for (const element of allElements(document.body)) {
      if (matches.length >= MAX_FIND_RESULTS) break
      if (SKIPPED_TAGS.has(element.tagName.toUpperCase()) || isHidden(element))
        continue
      const isInteractive = element.matches(INTERACTIVE_SELECTOR)
      if (!isInteractive && !ownText(element).trim()) continue
      const haystack =
        `${roleOf(element)} ${element.tagName} ${nameOf(element, isInteractive)} ${element.getAttribute('placeholder') ?? ''} ${element.getAttribute('name') ?? ''} ${element.id}`.toLowerCase()
      if (!words.every(word => haystack.includes(word))) continue
      const box = element.getBoundingClientRect()
      const isOffscreen =
        box.bottom < 0 ||
        box.top > innerHeight ||
        box.right < 0 ||
        box.left > innerWidth
      const place = isTopFrame
        ? ` at (${Math.round((box.left + box.width / 2) * screenshotScale)}, ${Math.round((box.top + box.height / 2) * screenshotScale)})${isOffscreen ? ' [OFF-VIEWPORT]' : ''}`
        : ''
      matches.push(`${lineOf(element, isInteractive)}${place}`)
    }
    return matches.join('\n')
  }

  function pageText(maxChars) {
    const main =
      document.querySelector('article, main, [role="main"]') ?? document.body
    const body = main.innerText.replace(/\n{3,}/g, '\n\n').trim()
    if (!isTopFrame) return body.slice(0, maxChars)
    const shown =
      body.length > maxChars
        ? `${body.slice(0, maxChars)}\n[cut at ${maxChars} of ${body.length} characters]`
        : body
    return `Title: ${document.title}\nURL: ${location.href}\n\n${shown}`
  }

  function announce(element) {
    element.dispatchEvent(new Event('input', { bubbles: true }))
    element.dispatchEvent(new Event('change', { bubbles: true }))
  }

  function setValue(ref, value) {
    const element = elementOf(ref)
    if (value === undefined || value === null)
      throw new Error(
        'value is missing. Give value: text for a field, the option text for a list, true or false for a checkbox.',
      )
    element.scrollIntoView({ block: 'center' })
    if (element.tagName === 'SELECT') {
      const option = [...element.options].find(
        candidate =>
          candidate.value === String(value) ||
          candidate.text.trim() === String(value).trim(),
      )
      if (!option)
        throw new Error(
          `No option "${value}". Options: ${[...element.options].map(candidate => candidate.text.trim()).join(', ')}`,
        )
      element.value = option.value
    } else if (element.type === 'checkbox' || element.type === 'radio') {
      const wanted = CHECKED_VALUES.has(String(value).toLowerCase())
      if (element.checked !== wanted) element.click()
      return `${ref} is now ${element.checked ? 'checked' : 'unchecked'}.`
    } else if (element.isContentEditable) {
      element.focus()
      element.textContent = String(value)
    } else if ('value' in element) {
      const prototype =
        element.tagName === 'TEXTAREA'
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype
      element.focus()
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(
        element,
        String(value),
      )
    } else {
      throw new Error(`${ref} is not a form field.`)
    }
    announce(element)
    return `Set ${ref}.`
  }

  function deepElementAt(x, y) {
    let found = document.elementFromPoint(x, y)
    while (found?.shadowRoot) {
      const inner = found.shadowRoot.elementFromPoint(x, y)
      if (!inner || inner === found) break
      found = inner
    }
    return found
  }

  function hostsOf(element) {
    const hosts = []
    let root = element.getRootNode()
    while (root?.host) {
      hosts.push(root.host)
      root = root.host.getRootNode()
    }
    return hosts
  }

  function domClick(ref) {
    const element = elementOf(ref)
    element.scrollIntoView({ block: 'center', inline: 'center' })
    element.focus?.()
    element.click()
    return true
  }

  function frameInfo() {
    return { url: location.href, width: innerWidth, height: innerHeight }
  }

  function target(ref) {
    const element = elementOf(ref)
    element.scrollIntoView({ block: 'center', inline: 'center' })
    const box = element.getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    const top = deepElementAt(x, y)
    const isReachable =
      top &&
      (top === element ||
        element.contains(top) ||
        top.contains(element) ||
        hostsOf(element).includes(top))
    const note = isReachable
      ? ''
      : `Warning: ${ref} is covered by another element (${top ? top.tagName.toLowerCase() : 'nothing'}), so the click may not reach it.`
    return { x, y, note }
  }

  function markUpload(ref) {
    const element = elementOf(ref)
    if (element.tagName !== 'INPUT' || element.type !== 'file')
      throw new Error(
        `${ref} is not a file input. Find the input with type=file.`,
      )
    element.setAttribute('data-ccz-upload', '')
    return true
  }

  function unmarkUpload() {
    for (const element of document.querySelectorAll('[data-ccz-upload]'))
      element.removeAttribute('data-ccz-upload')
    return true
  }

  try {
    const commands = {
      read,
      find,
      pageText,
      setValue,
      target,
      markUpload,
      unmarkUpload,
      domClick,
      frameInfo,
    }
    return { value: commands[command](...payload) }
  } catch (error) {
    return { error: error?.message ?? String(error) }
  }
}
