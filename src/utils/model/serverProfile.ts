import { getInitialSettings } from '../settings/settings.js'

export type ServerProfile = {
  baseUrl: string
  apiKey?: string
  model?: string
  maxParallel?: number
  temperature?: number
  thinking?: 'on' | 'off'
  notes?: string
  prompt?: 'lean' | 'full'
  warmUp?: boolean
  thinkingLimitChars?: number
  thinkingPauseRequests?: number
}

type Waiter = { start: () => void; signal?: AbortSignal; cancel: () => void }
type Lane = { running: number; waiting: Waiter[] }

const lanes = new Map<string, Lane>()

export function pickServerProfile(
  profiles: Record<string, ServerProfile>,
  url: string,
  model: string | undefined,
): ServerProfile | undefined {
  const onAddress = Object.values(profiles).filter(
    profile => profile.baseUrl === url,
  )
  if (!model) return onAddress[0]
  return (
    onAddress.find(profile => profile.model === model) ??
    onAddress.find(profile => !profile.model)
  )
}

export function activeServerProfile(): ServerProfile | undefined {
  if (process.env.OPENAI_AUTH_MODE) return undefined
  const url = process.env.OPENAI_BASE_URL
  if (!url) return undefined
  const profiles = (getInitialSettings().providerProfiles ?? {}) as Record<
    string,
    ServerProfile
  >
  return pickServerProfile(profiles, url, process.env.OPENAI_MODEL)
}

export function findProfileForModel(
  profiles: Record<string, ServerProfile>,
  model: string,
  activeUrl: string | undefined,
): ServerProfile | undefined {
  const owners = Object.values(profiles).filter(
    profile => profile.model === model,
  )
  if (owners.length === 0) return undefined
  if (owners.some(profile => profile.baseUrl === activeUrl)) return undefined
  return owners[0]
}

export function routedServerProfile(model: string): ServerProfile | undefined {
  if (process.env.OPENAI_AUTH_MODE) return undefined
  const profiles = (getInitialSettings().providerProfiles ?? {}) as Record<
    string,
    ServerProfile
  >
  return findProfileForModel(profiles, model, process.env.OPENAI_BASE_URL)
}

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('Aborted', 'AbortError')
}

function waitForTurn(lane: Lane, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const waiter: Waiter = {
      start: () => {
        signal?.removeEventListener('abort', waiter.cancel)
        resolve()
      },
      cancel: () => {
        lane.waiting = lane.waiting.filter(other => other !== waiter)
        reject(signal ? abortError(signal) : new Error('Aborted'))
      },
    }
    signal?.addEventListener('abort', waiter.cancel, { once: true })
    lane.waiting.push(waiter)
  })
}

export async function acquireServerSlot(
  profile: ServerProfile | undefined = activeServerProfile(),
  signal?: AbortSignal,
): Promise<() => void> {
  const limit = profile?.maxParallel
  if (!profile || !limit) return () => {}
  if (signal?.aborted) throw abortError(signal)
  const lane = lanes.get(profile.baseUrl) ?? { running: 0, waiting: [] }
  lanes.set(profile.baseUrl, lane)
  if (lane.running >= limit) await waitForTurn(lane, signal)
  else lane.running++

  let released = false
  return () => {
    if (released) return
    released = true
    const next = lane.waiting.shift()
    if (next) next.start()
    else lane.running--
  }
}
