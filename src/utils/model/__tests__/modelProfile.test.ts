import { afterAll, describe, expect, test } from 'bun:test'
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { chooseLeanMode } from '../leanMode.js'
import {
  currentModelProfile,
  currentProfileTarget,
  emptyModelProfile,
  modelProfileFileName,
  modelProfilePath,
  parseModelProfile,
  readModelProfile,
  recordMeasuredResult,
  updateModelProfile,
  writeModelProfile,
} from '../modelProfile.js'
import { pickServerProfile } from '../serverProfile.js'

const FAKE_KEY = 'sk-fake-secret-12345'
const SERVER = 'http://host:8140/v1'
const directory = mkdtempSync(join(tmpdir(), 'model-profiles-'))
const muse = { server: SERVER, model: 'muse' }
const qwen = { server: SERVER, model: 'qwen4' }

afterAll(() => rmSync(directory, { recursive: true, force: true }))

describe('profile files', () => {
  test('two models on one address get two files', () => {
    writeModelProfile(directory, emptyModelProfile(muse))
    writeModelProfile(directory, emptyModelProfile(qwen))
    expect(modelProfileFileName(muse)).not.toBe(modelProfileFileName(qwen))
    expect(readdirSync(directory).sort()).toEqual(
      [modelProfileFileName(muse), modelProfileFileName(qwen)].sort(),
    )
    expect(readModelProfile(directory, qwen)?.model).toBe('qwen4')
  })

  test('the name is safe for any model name and stable across a trailing slash', () => {
    const name = modelProfileFileName({
      server: `${SERVER}/`,
      model: '../Org/Model:7b?x',
    })
    expect(name).toMatch(/^[a-z0-9._-]+\.json$/)
    expect(name).not.toContain('..')
    expect(modelProfileFileName({ server: `${SERVER}/`, model: 'muse' })).toBe(
      modelProfileFileName(muse),
    )
  })

  test('the same model on another address gets another file', () => {
    expect(
      modelProfileFileName({ server: 'http://host:8141/v1', model: 'muse' }),
    ).not.toBe(modelProfileFileName(muse))
  })

  test('leaves no temporary file behind', () => {
    expect(readdirSync(directory).some(name => name.endsWith('.tmp'))).toBe(
      false,
    )
  })
})

describe('parseModelProfile', () => {
  test('a broken file counts as no profile', () => {
    expect(parseModelProfile('{"server":')).toBeUndefined()
    expect(parseModelProfile('[]')).toBeUndefined()
    expect(parseModelProfile('{"server":"x"}')).toBeUndefined()
    expect(
      parseModelProfile(
        JSON.stringify({
          ...emptyModelProfile(muse),
          chosen: { promptStyle: 'tiny' },
        }),
      ),
    ).toBeUndefined()
    const broken = { server: SERVER, model: 'broken' }
    writeFileSync(modelProfilePath(directory, broken), 'not json')
    expect(readModelProfile(directory, broken)).toBeUndefined()
    rmSync(modelProfilePath(directory, broken))
  })

  test('fills the four parts of a minimal file and drops unknown fields', () => {
    const parsed = parseModelProfile(
      JSON.stringify({ server: SERVER, model: 'muse', apiKey: FAKE_KEY }),
    )
    expect(parsed).toEqual(emptyModelProfile(muse))
  })
})

describe('secrets', () => {
  test('a key in the address or in the record is never written', () => {
    const target = {
      server: `http://user:${FAKE_KEY}@gpu.example.com:8000/v1?api_key=${FAKE_KEY}`,
      model: 'secret-model',
    }
    const path = writeModelProfile(directory, {
      ...emptyModelProfile(target),
      server: target.server,
      apiKey: FAKE_KEY,
    } as ReturnType<typeof emptyModelProfile>)
    expect(path).not.toContain(FAKE_KEY)
    expect(readFileSync(path, 'utf-8')).not.toContain(FAKE_KEY)
    expect(readModelProfile(directory, target)?.server).toBe(
      'http://gpu.example.com:8000/v1',
    )
    rmSync(path)
  })
})

describe('recordMeasuredResult', () => {
  const now = new Date('2027-01-02T00:00:00Z')
  const result = { ...muse, taskSet: 'hard-practice', build: '2.14.47' }

  test('adds a result and replaces the one for the same task set and build', () => {
    recordMeasuredResult({ ...result, passes: 4, runs: 6 }, directory, now)
    recordMeasuredResult({ ...result, passes: 5, runs: 6 }, directory, now)
    recordMeasuredResult(
      { ...result, build: '2.14.48', passes: 6, runs: 6 },
      directory,
      now,
    )
    const measured = readModelProfile(directory, muse)?.measured
    expect(measured?.map(entry => [entry.build, entry.passes])).toEqual([
      ['2.14.47', 5],
      ['2.14.48', 6],
    ])
    expect(measured?.[0]?.passRate).toBeCloseTo(5 / 6)
  })

  test('keeps what was chosen and refuses impossible counts', () => {
    updateModelProfile(directory, muse, profile => ({
      ...profile,
      chosen: { promptStyle: 'lean' },
    }))
    recordMeasuredResult({ ...result, passes: 1, runs: 2 }, directory, now)
    expect(readModelProfile(directory, muse)?.chosen.promptStyle).toBe('lean')
    expect(() =>
      recordMeasuredResult({ ...result, passes: 3, runs: 2 }, directory, now),
    ).toThrow()
    expect(() =>
      recordMeasuredResult({ ...result, passes: 0, runs: 0 }, directory, now),
    ).toThrow()
  })
})

describe('currentProfileTarget', () => {
  test('needs a model and an API-key style server', () => {
    expect(currentProfileTarget({})).toBeUndefined()
    expect(
      currentProfileTarget({
        OPENAI_MODEL: 'muse',
        OPENAI_AUTH_MODE: 'chatgpt',
      }),
    ).toBeUndefined()
    expect(
      currentProfileTarget({ OPENAI_MODEL: 'muse', OPENAI_BASE_URL: SERVER }),
    ).toEqual(muse)
    expect(currentProfileTarget({ OPENAI_BASE_URL: SERVER }, 'qwen4')).toEqual(
      qwen,
    )
  })
})

describe('prompt style precedence', () => {
  const museChoice = { provider: 'openai', model: 'muse' }
  const qwenChoice = { provider: 'openai', model: 'qwen4-35b' }

  test('with no profile the model name decides, as before', () => {
    expect(currentModelProfile()).toBeUndefined()
    expect(chooseLeanMode(museChoice)).toBe(false)
    expect(chooseLeanMode(qwenChoice)).toBe(true)
    expect(chooseLeanMode({ ...museChoice, profileStyle: undefined })).toBe(
      false,
    )
  })

  test('the profile beats the name list', () => {
    expect(chooseLeanMode({ ...museChoice, profileStyle: 'lean' })).toBe(true)
    expect(chooseLeanMode({ ...qwenChoice, profileStyle: 'full' })).toBe(false)
  })

  test('CCZ_PROMPT and the server profile beat the model profile', () => {
    expect(
      chooseLeanMode({ ...museChoice, profileStyle: 'lean', override: 'full' }),
    ).toBe(false)
    expect(
      chooseLeanMode({
        ...museChoice,
        profileStyle: 'lean',
        serverSetting: 'full',
      }),
    ).toBe(false)
    expect(
      chooseLeanMode({
        ...museChoice,
        profileStyle: 'full',
        serverSetting: 'lean',
      }),
    ).toBe(true)
  })

  test('other providers and signed-in accounts ignore the profile', () => {
    expect(
      chooseLeanMode({ provider: 'firstParty', profileStyle: 'lean' }),
    ).toBe(false)
    expect(
      chooseLeanMode({ ...museChoice, signedIn: true, profileStyle: 'lean' }),
    ).toBe(false)
  })
})

describe('pickServerProfile', () => {
  const profiles = {
    muse: { baseUrl: SERVER, model: 'muse', prompt: 'full' as const },
    qwen: { baseUrl: SERVER, model: 'qwen4', prompt: 'lean' as const },
    other: { baseUrl: 'http://host:9000/v1' },
  }

  test('two models on one address get their own profile', () => {
    expect(pickServerProfile(profiles, SERVER, 'qwen4')?.prompt).toBe('lean')
    expect(pickServerProfile(profiles, SERVER, 'muse')?.prompt).toBe('full')
  })

  test('a profile without a model matches the address for any model', () => {
    expect(pickServerProfile(profiles, 'http://host:9000/v1', 'anything')).toBe(
      profiles.other,
    )
    const mixed = { ...profiles, shared: { baseUrl: SERVER, notes: 'shared' } }
    expect(pickServerProfile(mixed, SERVER, 'gemma')?.notes).toBe('shared')
    expect(pickServerProfile(mixed, SERVER, 'muse')?.model).toBe('muse')
  })

  test('a profile that names another model does not match', () => {
    expect(pickServerProfile(profiles, SERVER, 'gemma')).toBeUndefined()
  })

  test('with no current model the first profile on the address matches, as before', () => {
    expect(pickServerProfile(profiles, SERVER, undefined)).toBe(profiles.muse)
    expect(pickServerProfile(profiles, 'http://nowhere/v1', 'muse')).toBe(
      undefined,
    )
  })
})
