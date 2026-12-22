export function recordSteps() {
  if (window.__cczRecorder) return true
  window.__cczRecorder = true

  const MAX_NAME_CHARS = 60
  const ROLES = {
    A: 'link',
    BUTTON: 'button',
    SELECT: 'list',
    TEXTAREA: 'text field',
    INPUT: 'field',
    SUMMARY: 'button',
  }
  const INPUT_ROLES = {
    checkbox: 'checkbox',
    radio: 'option',
    submit: 'button',
    button: 'button',
    password: 'password field',
  }

  function clip(value) {
    const flat = String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
    return flat.length > MAX_NAME_CHARS
      ? `${flat.slice(0, MAX_NAME_CHARS)}...`
      : flat
  }

  function roleOf(element) {
    const explicit = element.getAttribute('role')
    if (explicit) return explicit
    if (element.tagName === 'INPUT')
      return INPUT_ROLES[element.type] ?? ROLES.INPUT
    return ROLES[element.tagName] ?? element.tagName.toLowerCase()
  }

  function nameOf(element) {
    const isSecret = element.type === 'password'
    return clip(
      element.getAttribute('aria-label') ||
        element.labels?.[0]?.innerText ||
        element.getAttribute('placeholder') ||
        element.getAttribute('title') ||
        element.getAttribute('name') ||
        (isSecret ? '' : element.innerText),
    )
  }

  function describe(element) {
    return `${roleOf(element)} "${nameOf(element)}"`
  }

  function send(text) {
    chrome.runtime.sendMessage({ type: 'demo_step', text }).catch(() => {})
  }

  function actionable(start) {
    return (
      start.closest?.(
        'a, button, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], input[type="submit"], input[type="button"]',
      ) ?? null
    )
  }

  document.addEventListener(
    'click',
    event => {
      const element = actionable(event.target)
      if (element) send(`Clicked ${describe(element)}`)
    },
    true,
  )

  document.addEventListener(
    'change',
    event => {
      const element = event.target
      if (element.tagName === 'SELECT') {
        const chosen = element.selectedOptions[0]?.text ?? ''
        send(`Chose "${clip(chosen)}" in ${describe(element)}`)
      } else if (element.type === 'checkbox' || element.type === 'radio') {
        send(`${element.checked ? 'Ticked' : 'Unticked'} ${describe(element)}`)
      } else if (
        element.tagName === 'INPUT' ||
        element.tagName === 'TEXTAREA'
      ) {
        send(`Typed into ${describe(element)}`)
      }
    },
    true,
  )

  document.addEventListener(
    'keydown',
    event => {
      const isField =
        event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA'
      if (event.key === 'Enter' && isField)
        send(`Pressed Enter in ${describe(event.target)}`)
    },
    true,
  )
  return true
}
