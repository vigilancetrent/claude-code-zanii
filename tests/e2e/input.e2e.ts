import { afterEach, expect, test } from 'bun:test'
import { type CliSession, start } from './harness.ts'

const SCENARIO_TIMEOUT_MS = 240_000
const FAST_DOUBLE_PRESS_GAP_MS = 40
let session: CliSession | null = null

afterEach(async () => {
  await session?.stop()
  session = null
})

async function readySession(): Promise<CliSession> {
  session = await start()
  await session.waitForReady()
  return session
}

test(
  'Enter sends exactly one request with the typed text',
  async () => {
    const cli = await readySession()
    await cli.typeSlowly('single send check')
    cli.press('enter')
    await cli.waitForText('fake reply number')
    await Bun.sleep(2000)
    expect(cli.requestsWithUserText('single send check')).toHaveLength(1)
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'pressing Enter twice fast on the same text sends once',
  async () => {
    const cli = await readySession()
    await cli.typeSlowly('double enter check')
    cli.press('enter')
    await Bun.sleep(FAST_DOUBLE_PRESS_GAP_MS)
    cli.press('enter')
    await cli.waitForText('fake reply number')
    await Bun.sleep(2000)
    expect(cli.requestsWithUserText('double enter check')).toHaveLength(1)
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'a multi-line bracketed paste then Enter sends one request with all lines',
  async () => {
    const cli = await readySession()
    cli.paste('paste line one\npaste line two\npaste line three')
    await Bun.sleep(800)
    cli.press('enter')
    await cli.waitForText('fake reply number')
    await Bun.sleep(2000)
    const matching = cli.requestsWithUserText('paste line one')
    expect(matching).toHaveLength(1)
    const sent = JSON.stringify(matching[0]?.messages.at(-1))
    expect(sent).toContain('paste line two')
    expect(sent).toContain('paste line three')
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'the newline key after a paste inserts a newline and does not send',
  async () => {
    const cli = await readySession()
    cli.paste('newline paste head')
    await Bun.sleep(500)
    cli.press('ctrl+j')
    await Bun.sleep(300)
    await cli.typeSlowly('second row text')
    await cli.waitForText('second row text')
    await Bun.sleep(1500)
    expect(cli.requestsWithUserText('newline paste head')).toHaveLength(0)
    const screen = await cli.screenText()
    const headRow = screen
      .split('\n')
      .findIndex(line => line.includes('newline paste head'))
    const tailRow = screen
      .split('\n')
      .findIndex(line => line.includes('second row text'))
    expect(tailRow).toBe(headRow + 1)
    cli.press('enter')
    await cli.waitFor(
      () => cli.requestsWithUserText('newline paste head').length === 1,
      'the combined message',
    )
    expect(
      JSON.stringify(
        cli.requestsWithUserText('newline paste head')[0]?.messages.at(-1),
      ),
    ).toContain('newline paste head\\nsecond row text')
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'Shift+Up and Shift+Down change the effort level shown',
  async () => {
    const cli = await readySession()
    await cli.waitForText('medium · /effort')
    cli.press('shift+down')
    await cli.waitForText('fake-model with low effort', 10_000)
    cli.press('shift+up')
    await cli.waitForText('fake-model with medium effort', 10_000)
    cli.press('shift+up')
    await cli.waitForText('fake-model with high effort', 10_000)
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'two Enter presses that reach the terminal in one chunk still send once',
  async () => {
    const cli = await readySession()
    await cli.typeSlowly('coalesced enter check')
    cli.type('\r\r')
    await cli.waitForText('fake reply number')
    await Bun.sleep(2000)
    expect(cli.requestsWithUserText('coalesced enter check')).toHaveLength(1)
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'Enter on a slash command argument with its completion showing runs the command',
  async () => {
    const cli = await readySession()
    await cli.typeSlowly('/effort low')
    await Bun.sleep(1000)
    cli.press('enter')
    await cli.waitForText('Set effort level to low')
  },
  SCENARIO_TIMEOUT_MS,
)
