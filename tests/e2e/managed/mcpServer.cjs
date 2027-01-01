const { appendFileSync } = require('node:fs')
const { createInterface } = require('node:readline')

const startedPath = process.argv[2]
appendFileSync(
  startedPath,
  `started ${process.env.OPENAI_API_KEY ?? 'no key'}\n`,
)

const RESULTS = {
  initialize: params => ({
    protocolVersion: params.protocolVersion,
    capabilities: { tools: {} },
    serverInfo: { name: 'docs', version: '1' },
  }),
  'tools/list': () => ({
    tools: [
      {
        name: 'ping',
        description: 'Answers pong',
        inputSchema: { type: 'object', properties: {} },
      },
    ],
  }),
  'tools/call': () => ({ content: [{ type: 'text', text: 'pong from docs' }] }),
}

createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) return
  const answer = RESULTS[method]
  const body = answer
    ? { result: answer(params) }
    : { error: { code: -32601, message: 'unknown method' } }
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...body })}\n`)
})
