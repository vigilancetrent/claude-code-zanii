import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCENARIOS_DIR = join(
  dirname(dirname(fileURLToPath(import.meta.url))),
  'scenarios',
)

const DEFAULT_MODEL = 'kit-model'

const SCENARIO_FIELDS = new Set([
  'name',
  'description',
  'model',
  'refuse_connections',
  'replies',
])

const REPLY_FIELDS = new Set([
  'when',
  'repeat',
  'status',
  'retry_after_seconds',
  'text',
  'tool_calls',
  'finish_reason',
  'answer_model',
  'usage',
  'first_byte_delay_ms',
  'chunk_delay_ms',
  'cut_off',
  'broken_json',
])

const CONDITION_FIELDS = new Set([
  'has_tools',
  'last_role',
  'last_user_contains',
])

function rejectUnknownFields(value, allowed, place) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${place} must be an object`)
  }
  const unknown = Object.keys(value).filter(field => !allowed.has(field))
  if (unknown.length > 0) {
    throw new Error(`${place} has unknown fields: ${unknown.join(', ')}`)
  }
}

export function listScenarioNames() {
  return readdirSync(SCENARIOS_DIR)
    .filter(file => file.endsWith('.json'))
    .map(file => file.slice(0, -'.json'.length))
}

export function loadScenario(nameOrPath) {
  const bundledPath = join(SCENARIOS_DIR, `${nameOrPath}.json`)
  const path = existsSync(bundledPath) ? bundledPath : nameOrPath
  const scenario = JSON.parse(readFileSync(path, 'utf8'))
  rejectUnknownFields(scenario, SCENARIO_FIELDS, 'scenario')
  if (!Array.isArray(scenario.replies)) {
    throw new Error('scenario.replies must be a list')
  }
  scenario.replies.forEach((reply, index) => {
    rejectUnknownFields(reply, REPLY_FIELDS, `replies[${index}]`)
    rejectUnknownFields(
      reply.when ?? {},
      CONDITION_FIELDS,
      `replies[${index}].when`,
    )
  })
  return { model: DEFAULT_MODEL, refuse_connections: false, ...scenario }
}

function messageText(message) {
  if (typeof message?.content === 'string') return message.content
  if (!Array.isArray(message?.content)) return ''
  return message.content.map(part => part?.text ?? '').join('')
}

function conditionHolds(condition, request) {
  const messages = request.messages
  if (condition.has_tools !== undefined) {
    const hasTools = (request.tools?.length ?? 0) > 0
    if (hasTools !== condition.has_tools) return false
  }
  if (condition.last_role !== undefined) {
    if (messages.at(-1)?.role !== condition.last_role) return false
  }
  if (condition.last_user_contains !== undefined) {
    const lastUser = messages.findLast(message => message.role === 'user')
    return messageText(lastUser).includes(condition.last_user_contains)
  }
  return true
}

export function createReplyPicker(scenario) {
  const usedReplies = new Set()
  return function pickReply(request) {
    const reply = scenario.replies.find(
      candidate =>
        !usedReplies.has(candidate) &&
        conditionHolds(candidate.when ?? {}, request),
    )
    if (reply && !reply.repeat) usedReplies.add(reply)
    return reply ?? null
  }
}
