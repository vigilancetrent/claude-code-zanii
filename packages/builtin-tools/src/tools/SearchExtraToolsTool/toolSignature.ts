import { zodToJsonSchema } from 'src/utils/zodToJsonSchema.js'

type JsonSchema = {
  type?: string | string[]
  enum?: unknown[]
  items?: JsonSchema
  properties?: Record<string, JsonSchema>
  required?: string[]
  description?: string
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
}

type DescribedTool = {
  name: string
  inputJSONSchema?: unknown
  inputSchema?: unknown
}

const MAX_ENUM_VALUES = 16
const MAX_NOTE_CHARS = 90

function typeOf(schema: JsonSchema): string {
  if (schema.enum)
    return schema.enum
      .slice(0, MAX_ENUM_VALUES)
      .map(value => JSON.stringify(value))
      .join('|')
  const variants = schema.anyOf ?? schema.oneOf
  if (variants) return variants.map(typeOf).join('|')
  if (schema.type === 'array')
    return `${schema.items ? typeOf(schema.items) : 'any'}[]`
  if (schema.type === 'object' && schema.properties)
    return `{${paramsOf(schema).join(', ')}}`
  if (Array.isArray(schema.type)) return schema.type.join('|')
  return schema.type ?? 'any'
}

function paramsOf(schema: JsonSchema): string[] {
  const required = new Set(schema.required ?? [])
  return Object.entries(schema.properties ?? {}).map(
    ([name, param]) =>
      `${name}${required.has(name) ? '' : '?'}: ${typeOf(param)}`,
  )
}

function noteOf(description: string | undefined): string {
  const flat = (description ?? '').replace(/\s+/g, ' ').trim()
  const sentence = flat.split(/(?<=\.)\s/)[0] ?? ''
  return sentence.length > MAX_NOTE_CHARS
    ? `${sentence.slice(0, MAX_NOTE_CHARS)}...`
    : sentence
}

function schemaOf(tool: DescribedTool): JsonSchema | null {
  try {
    if (tool.inputJSONSchema) return tool.inputJSONSchema as JsonSchema
    return zodToJsonSchema(tool.inputSchema as never) as JsonSchema
  } catch {
    return null
  }
}

export function describeToolParams(tool: DescribedTool): string {
  const schema = schemaOf(tool)
  if (!schema?.properties || Object.keys(schema.properties).length === 0)
    return `${tool.name}: params {}`
  const notes = Object.entries(schema.properties)
    .map(([name, param]) => [name, noteOf(param.description)] as const)
    .filter(([, note]) => note)
    .map(([name, note]) => `    ${name}: ${note}`)
  return [
    `${tool.name}: params {${paramsOf(schema).join(', ')}}`,
    ...notes,
  ].join('\n')
}
