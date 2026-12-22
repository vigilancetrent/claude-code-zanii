import { MAX_SCRIPT_RESULT_CHARS } from './config.js'
import { cdp } from './debugger.js'
import { text } from './result.js'
import { requireTab } from './tabs.js'

export async function runScript({ tabId, text: code }) {
  await requireTab(tabId)
  if (!code)
    throw new Error(
      'No JavaScript given. Put the code in the "text" parameter.',
    )
  const { result, exceptionDetails } = await cdp(tabId, 'Runtime.evaluate', {
    expression: String(code),
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  })
  if (exceptionDetails)
    throw new Error(
      exceptionDetails.exception?.description ?? exceptionDetails.text,
    )
  const value =
    result.value === undefined
      ? (result.description ?? 'undefined')
      : JSON.stringify(result.value)
  return text(String(value).slice(0, MAX_SCRIPT_RESULT_CHARS))
}
