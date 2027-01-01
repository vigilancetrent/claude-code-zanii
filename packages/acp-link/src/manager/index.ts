import { randomBytes } from 'node:crypto'
import { serve } from '@hono/node-server'
import { ProcessManager } from './manager.js'
import { createApp } from './routes.js'

const DEFAULT_MANAGER_HOST = '127.0.0.1'

export async function startManager(port: number): Promise<void> {
  const configuredToken = process.env.ACP_MANAGER_TOKEN
  const token = configuredToken || randomBytes(32).toString('base64url')
  const host = process.env.ACP_MANAGER_HOST || DEFAULT_MANAGER_HOST
  const manager = new ProcessManager()
  const app = createApp(manager, token)

  // Health check
  app.get('/health', c => c.json({ status: 'ok' }))

  let shuttingDown = false
  const shutdown = async () => {
    if (shuttingDown) return
    shuttingDown = true
    console.log('Shutting down...')
    await manager.shutdownAll()
    process.exit(0)
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)

  const server = serve({ fetch: app.fetch, port, hostname: host })
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `\n  Error: port ${port} is already in use. Use --port to specify a different port.\n`,
      )
    } else {
      console.error(`\n  Error: ${err.message}\n`)
    }
    process.exit(1)
  })

  console.log()
  console.log(`  🖥️  ACP Manager`)
  console.log()
  if (configuredToken) {
    console.log(`    URL:   http://${host}:${port}`)
    console.log('    Token: from ACP_MANAGER_TOKEN')
  } else {
    console.log(`    URL:   http://${host}:${port}/#token=${token}`)
    console.log(`    Token: ${token}`)
  }
  console.log()
  console.log(`  Press Ctrl+C to stop`)
  console.log()

  // Keep running
  await new Promise(() => {})
}
