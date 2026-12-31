let isRunning = false

export function isConductorRun(): boolean {
  return isRunning
}

export function setConductorRun(value: boolean): void {
  isRunning = value
}
