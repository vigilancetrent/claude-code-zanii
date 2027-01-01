import { runProviderDoctor, type Step } from '../cli/handlers/providerDoctor.js'
import type { Profile } from '../utils/model/connections.js'

export type ServerCheckFetch = (
  url: string,
  init?: RequestInit,
) => Promise<Response>

export const SERVER_CHECK_TIMEOUT_MS = 8_000

const MODEL_LIST_INFO = /^\d+ models/

function failureReason(info: string): string {
  if (/timed? ?out|TimeoutError|AbortError/i.test(info)) {
    return `no answer within ${SERVER_CHECK_TIMEOUT_MS / 1000} seconds (timeout)`
  }
  if (/ECONNREFUSED|refused|Unable to connect|ConnectionRefused/i.test(info)) {
    return 'connection refused'
  }
  const status = /^HTTP (\d{3})/.exec(info)?.[1]
  if (status === '401' || status === '403') {
    return `the server refused the key (HTTP ${status})`
  }
  if (status) return `the server answered HTTP ${status}`
  return info
}

export function describeServerCheck(steps: Step[]): string {
  const last = steps[steps.length - 1]
  if (!last) return 'Server not checked.'
  if (last.name === 'config') {
    return last.ok
      ? 'Server not checked.'
      : `Not reachable: the address is not usable (${last.info}).`
  }
  if (last.ok) return `Reachable: the server lists ${last.info}.`
  if (last.info.startsWith('0 models')) {
    return 'Reachable, but the server lists no models.'
  }
  if (MODEL_LIST_INFO.test(last.info)) {
    return `Reachable, but ${last.hint ?? 'the model is not in its list'}.`
  }
  return `Not reachable: ${failureReason(last.info)}. ${last.hint ?? ''}`.trim()
}

export async function checkSavedServer(
  profile: Pick<Profile, 'baseUrl' | 'apiKey' | 'model'>,
  fetchImpl?: ServerCheckFetch,
): Promise<string> {
  try {
    const steps = await runProviderDoctor({
      baseUrl: profile.baseUrl,
      apiKey: profile.apiKey,
      model: profile.model,
      tier: 'catalog',
      fetch: fetchImpl,
      timeoutMs: SERVER_CHECK_TIMEOUT_MS,
    })
    return describeServerCheck(steps)
  } catch (error) {
    return `Not reachable: ${failureReason(String(error))}.`
  }
}
