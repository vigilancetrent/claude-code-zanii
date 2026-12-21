import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  needsNetworkSetup,
  parseWorkerStart,
  readSettingsEnv,
} from '../directWorkerStart.js'

test('only a plain worker start skips the full program', () => {
  expect(parseWorkerStart(['work', 'w.json'])).toEqual({
    config: 'w.json',
    once: false,
  })
  expect(parseWorkerStart(['work', '--once', 'w.json'])).toEqual({
    config: 'w.json',
    once: true,
  })
  for (const args of [
    [],
    ['work'],
    ['work', '--help'],
    ['work', 'w.json', '--debug'],
    ['work-status'],
    ['please', 'work'],
    ['work', 'on', 'this'],
  ])
    expect(parseWorkerStart(args)).toBeUndefined()
})

test('a proxy or own certificate needs the full start', () => {
  expect(needsNetworkSetup({ HTTPS_PROXY: 'http://proxy' })).toBe(true)
  expect(needsNetworkSetup({ https_proxy: 'http://proxy' })).toBe(true)
  expect(needsNetworkSetup({ NODE_EXTRA_CA_CERTS: 'ca.pem' })).toBe(true)
  expect(needsNetworkSetup({ HTTPS_PROXY: '', PATH: '/bin' })).toBe(false)
})

test('settings env is read, and a missing or broken file is empty', () => {
  const folder = mkdtempSync(join(tmpdir(), 'ccz-worker-start-'))
  const path = join(folder, 'settings.json')
  expect(readSettingsEnv(path)).toEqual({})
  writeFileSync(path, '{ broken')
  expect(readSettingsEnv(path)).toEqual({})
  writeFileSync(path, '{"env":{"A":"x","B":1}}')
  expect(readSettingsEnv(path)).toEqual({ A: 'x', B: '1' })
  rmSync(folder, { recursive: true })
})
