import type { Reference } from './types'

export const memoryLeakReference: Reference = {
  files: {
    'src/bus.ts': `type Listener = (value: string) => void
const listeners = new Set<{ call: Listener }>()

export function subscribe(call: Listener) {
  const entry = { call }
  listeners.add(entry)
  return () => {
    listeners.delete(entry)
  }
}

export function publish(value: string) {
  for (const { call } of listeners) call(value)
}

export function listenerCount() {
  return listeners.size
}
`,
    'src/server.ts': `import { publish } from './bus'

type Request = { session: string; path: string; body?: string }
type Session = { hits: number; lastUsed: number }

const SESSION_LIFETIME_MS = 1000

let clock = () => Date.now()
export function setClock(next: () => number) {
  clock = next
}

const sessions = new Map<string, Session>()

function removeOldSessions(now: number) {
  for (const [id, session] of sessions) if (now - session.lastUsed >= SESSION_LIFETIME_MS) sessions.delete(id)
}

function useSession(id: string): Session {
  const now = clock()
  removeOldSessions(now)
  const session = sessions.get(id) ?? { hits: 0, lastUsed: now }
  session.lastUsed = now
  sessions.set(id, session)
  return session
}

export async function handle(request: Request): Promise<string> {
  const hits = ++useSession(request.session).hits
  await new Promise(resolve => setTimeout(resolve, 1))
  if (request.path === '/fail') throw new Error('failed')
  publish(request.path)
  return request.path + ':' + hits
}

export function stats() {
  return { sessions: sessions.size, cached: 0 }
}
`,
  },
  wrong: [
    {
      name: 'counts the lifetime of a session from its first use',
      edits: [
        {
          file: 'src/server.ts',
          find: '  session.lastUsed = now\n',
          put: '',
        },
      ],
    },
  ],
}
