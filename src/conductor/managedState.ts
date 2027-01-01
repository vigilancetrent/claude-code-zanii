import type { ConductorJob } from './jobFile.js'

let managedJob: ConductorJob | null = null

export function isManagedRun(): boolean {
  return managedJob !== null
}

export function getManagedJob(): ConductorJob | null {
  return managedJob
}

export function setManagedJob(job: ConductorJob | null): void {
  managedJob = job
}
