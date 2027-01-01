export type InteractiveHost = {
  showNotice: (text: string) => void
  cancelCurrentTurn: () => boolean
}

let registeredHost: InteractiveHost | null = null

export function registerInteractiveHost(host: InteractiveHost): () => void {
  registeredHost = host
  return () => {
    if (registeredHost === host) registeredHost = null
  }
}

export function getInteractiveHost(): InteractiveHost | null {
  return registeredHost
}
