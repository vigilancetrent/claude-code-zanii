export class RequestRouter {
  private nextRequestId = 1
  private readonly waitingClients = new Map<number, number>()

  start(clientId: number): number {
    const requestId = this.nextRequestId++
    this.waitingClients.set(requestId, clientId)
    return requestId
  }

  finish(requestId: unknown): number | undefined {
    const answered =
      typeof requestId === 'number' && this.waitingClients.has(requestId)
        ? requestId
        : this.waitingClients.keys().next().value
    if (answered === undefined) return undefined
    const clientId = this.waitingClients.get(answered)
    this.waitingClients.delete(answered)
    return clientId
  }

  forget(clientId: number): void {
    for (const [requestId, waiting] of this.waitingClients)
      if (waiting === clientId) this.waitingClients.delete(requestId)
  }
}
