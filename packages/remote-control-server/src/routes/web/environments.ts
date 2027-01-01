import { Hono } from 'hono'
import { uuidAuth } from '../../auth/middleware'
import { listWebEnvironments } from '../../services/environment'

const app = new Hono()

app.get('/environments', uuidAuth, async c => {
  const environments = listWebEnvironments(
    c.get('uuid')!,
    c.get('hasApiKey') === true,
  )
  return c.json(environments, 200)
})

export default app
