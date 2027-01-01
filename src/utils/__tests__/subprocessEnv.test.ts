import { describe, expect, test } from 'bun:test'
import { scrubSubprocessEnv, stripUrlCredentials } from '../subprocessEnv'

describe('scrubSubprocessEnv', () => {
  test('removes provider keys and tokens', () => {
    const scrubbed = scrubSubprocessEnv(
      {
        OPENAI_API_KEY: 'a',
        GEMINI_API_KEY: 'b',
        GROK_API_KEY: 'c',
        XAI_API_KEY: 'd',
        ANTHROPIC_API_KEY: 'e',
        ANTHROPIC_AUTH_TOKEN: 'f',
        DEEPSEEK_API_KEY: 'g',
        CLAUDE_CODE_OAUTH_TOKEN: 'h',
        AWS_SECRET_ACCESS_KEY: 'i',
        INPUT_ANTHROPIC_API_KEY: 'j',
      },
      [],
      'everything',
    )
    expect(scrubbed).toEqual({})
  })

  test('by default removes model keys and leaves cloud tool credentials alone', () => {
    const scrubbed = scrubSubprocessEnv(
      {
        OPENAI_API_KEY: 'a',
        ANTHROPIC_API_KEY: 'b',
        AWS_BEARER_TOKEN_BEDROCK: 'c',
        AWS_SECRET_ACCESS_KEY: 'd',
        GOOGLE_APPLICATION_CREDENTIALS: 'e',
        AZURE_CLIENT_SECRET: 'f',
      },
      [],
    )
    expect(scrubbed).toEqual({
      AWS_SECRET_ACCESS_KEY: 'd',
      GOOGLE_APPLICATION_CREDENTIALS: 'e',
      AZURE_CLIENT_SECRET: 'f',
    })
  })

  test('keeps ordinary variables', () => {
    const env = { PATH: '/bin', HOME: '/home/u', GITHUB_TOKEN: 't' }
    expect(scrubSubprocessEnv(env, [])).toEqual(env)
  })

  test('matches names without regard to case', () => {
    expect(scrubSubprocessEnv({ OpenAI_Api_Key: 'a' }, [])).toEqual({})
  })

  test('keeps a variable named in the keep list', () => {
    const scrubbed = scrubSubprocessEnv(
      { OPENAI_API_KEY: 'a', GEMINI_API_KEY: 'b' },
      ['openai_api_key'],
    )
    expect(scrubbed).toEqual({ OPENAI_API_KEY: 'a' })
  })

  test('strips a user and password from base URL values', () => {
    const scrubbed = scrubSubprocessEnv(
      {
        OPENAI_BASE_URL: 'https://user:secret@host.example/v1',
        ANTHROPIC_BASE_URL: 'https://host.example/v1',
        HOMEPAGE: 'https://user:secret@host.example',
      },
      [],
    )
    expect(scrubbed.OPENAI_BASE_URL).toBe('https://host.example/v1')
    expect(scrubbed.ANTHROPIC_BASE_URL).toBe('https://host.example/v1')
    expect(scrubbed.HOMEPAGE).toBe('https://user:secret@host.example')
  })

  test('leaves a kept base URL untouched', () => {
    const value = 'https://user:secret@host.example/v1'
    expect(
      scrubSubprocessEnv({ OPENAI_BASE_URL: value }, ['OPENAI_BASE_URL'])
        .OPENAI_BASE_URL,
    ).toBe(value)
  })

  test('does not change the input object', () => {
    const env = { OPENAI_API_KEY: 'a' }
    scrubSubprocessEnv(env, [])
    expect(env.OPENAI_API_KEY).toBe('a')
  })
})

describe('stripUrlCredentials', () => {
  test('removes a token used as the user name', () => {
    expect(stripUrlCredentials('http://token@localhost:8080/v1')).toBe(
      'http://localhost:8080/v1',
    )
  })

  test('removes credentials that contain an unescaped at sign', () => {
    expect(stripUrlCredentials('https://u:p@ss@host/v1')).toBe(
      'https://host/v1',
    )
  })

  test('keeps an at sign that appears only in the path or query', () => {
    const value = 'https://host/v1?email=a@b.c'
    expect(stripUrlCredentials(value)).toBe(value)
  })

  test('keeps a value that is not a URL', () => {
    expect(stripUrlCredentials('not a url')).toBe('not a url')
  })
})
