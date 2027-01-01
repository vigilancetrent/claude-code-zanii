import { cpus } from 'node:os'

const SAMPLE_MS = 250

export type CpuTimes = { idle: number; total: number }

export function readCpuTimes(): CpuTimes {
  let idle = 0
  let total = 0
  for (const { times } of cpus()) {
    idle += times.idle
    total += times.user + times.nice + times.sys + times.irq + times.idle
  }
  return { idle, total }
}

export function busyShare(
  before: CpuTimes,
  after: CpuTimes,
): number | undefined {
  const total = after.total - before.total
  if (!(total > 0)) return undefined
  const share = 1 - (after.idle - before.idle) / total
  return Math.round(Math.min(1, Math.max(0, share)) * 100) / 100
}

export async function measureCpuBusy(): Promise<number | undefined> {
  const before = readCpuTimes()
  await new Promise(resolve => setTimeout(resolve, SAMPLE_MS))
  return busyShare(before, readCpuTimes())
}
