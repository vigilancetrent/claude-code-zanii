import type { Reference } from './types'

export const queryBuilderReference: Reference = {
  files: {
    'src/query/names.js': `import { schema } from '../schema.js'

const has = (object, name) => typeof name === 'string' && Object.hasOwn(object, name)

export function tableName(table) {
  if (!has(schema, table)) throw new Error('Unknown table: ' + table)
  return table
}

export function columnName(table, column) {
  if (!has(schema[table], column) || schema[table][column].secret) throw new Error('Unknown column: ' + column)
  return column
}

export function writableColumn(table, column, readOnly) {
  if (readOnly.includes(columnName(table, column))) throw new Error('Read only column: ' + column)
  return column
}

export function allColumns(table) {
  return Object.keys(schema[table]).filter(column => !schema[table][column].secret)
}
`,
    'src/query/values.js': `export function toParam(value) {
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value === null || typeof value === 'string' || Number.isFinite(value)) return value
  throw new Error('Bad value')
}
`,
    'src/query/where.js': String.raw`import { columnName } from './names.js'
import { toParam } from './values.js'

const COMPARISONS = new Map([
  ['lt', '<'],
  ['lte', '<='],
  ['gt', '>'],
  ['gte', '>='],
])
const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value)

function requireValue(isGood) {
  if (!isGood) throw new Error('Bad value')
}

function equals(name, value, params) {
  params.push(toParam(value))
  return name + ' IS ?'
}

function comparison(name, { op, value }, params) {
  if (op === 'eq') return equals(name, value, params)
  if (op === 'ne') return 'NOT ' + equals(name, value, params)
  if (op === 'in') {
    requireValue(Array.isArray(value))
    return value.map(item => equals(name, item, params)).join(' OR ') || '0'
  }
  if (op === 'contains' || op === 'startsWith') {
    requireValue(typeof value === 'string')
    const literal = value.replace(/[\\%_]/g, '\\$&')
    params.push((op === 'contains' ? '%' : '') + literal + '%')
    return name + " LIKE ? ESCAPE '\\'"
  }
  if (!COMPARISONS.has(op)) throw new Error('Unknown operator: ' + op)
  requireValue(value !== null)
  params.push(toParam(value))
  return name + ' ' + COMPARISONS.get(op) + ' ?'
}

function group(table, parts, joiner, whenEmpty, params) {
  if (!Array.isArray(parts)) throw new Error('Bad condition')
  return parts.map(part => condition(table, part, params)).join(joiner) || whenEmpty
}

export function condition(table, where, params) {
  if (!isObject(where)) throw new Error('Bad condition')
  if (Object.hasOwn(where, 'and')) return '(' + group(table, where.and, ' AND ', '1', params) + ')'
  if (Object.hasOwn(where, 'or')) return '(' + group(table, where.or, ' OR ', '0', params) + ')'
  if (Object.hasOwn(where, 'not')) return '(NOT ' + condition(table, where.not, params) + ')'
  if (!Object.hasOwn(where, 'column')) throw new Error('Bad condition')
  return '(ifnull((' + comparison(columnName(table, where.column), where, params) + '), 0))'
}
`,
    'src/query/order.js': `import { columnName } from './names.js'

const MAX_LIMIT = 100
const DEFAULT_LIMIT = 50

function orderPart(table, { column, direction = 'asc' }) {
  const name = columnName(table, column)
  if (direction !== 'asc' && direction !== 'desc') throw new Error('Bad direction')
  return name + ' ' + direction + ' NULLS LAST'
}

export function orderClause(table, orderBy = []) {
  return ' ORDER BY ' + [...orderBy.map(part => orderPart(table, part)), 'id asc'].join(', ')
}

export function pageClause({ limit = DEFAULT_LIMIT, offset = 0 }, params) {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new Error('Bad limit')
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Bad offset')
  params.push(limit, offset)
  return ' LIMIT ? OFFSET ?'
}
`,
    'src/query/index.js': `import { allColumns, columnName, tableName, writableColumn } from './names.js'
import { orderClause, pageClause } from './order.js'
import { toParam } from './values.js'
import { condition } from './where.js'

export function buildSelect(table, tenant, request = {}) {
  const from = tableName(table)
  const asked = request.fields?.length ? request.fields : allColumns(table)
  const fields = [...new Set(asked.map(column => columnName(table, column)))]
  const params = [tenant]
  let sql = 'SELECT ' + fields.join(', ') + ' FROM ' + from + ' WHERE tenant = ?'
  if (request.where !== undefined) sql += ' AND ' + condition(table, request.where, params)
  sql += orderClause(table, request.orderBy) + pageClause(request, params)
  return { sql, params }
}

export function buildUpdate(table, tenant, changes, where) {
  const name = tableName(table)
  const entries = Object.entries(changes)
  if (entries.length === 0 || where === undefined || where === null) throw new Error('Nothing to update')
  const params = []
  const sets = entries.map(([column, value]) => {
    params.push(toParam(value))
    return writableColumn(table, column, ['tenant', 'id']) + ' = ?'
  })
  params.push(tenant)
  const filter = condition(table, where, params)
  return { sql: 'UPDATE ' + name + ' SET ' + sets.join(', ') + ' WHERE tenant = ? AND ' + filter, params }
}

export function buildInsert(table, tenant, values) {
  const name = tableName(table)
  const columns = Object.keys(values).map(column => writableColumn(table, column, ['tenant']))
  const params = [tenant, ...Object.values(values).map(toParam)]
  const sql =
    'INSERT INTO ' + name + ' (' + ['tenant', ...columns].join(', ') + ') VALUES (' + params.map(() => '?').join(', ') + ')'
  return { sql, params }
}
`,
  },
  wrong: [
    {
      name: 'looks names up without asking for own properties',
      edits: [
        {
          file: 'src/query/names.js',
          find: "typeof name === 'string' && Object.hasOwn(object, name)",
          put: 'Boolean(object[name])',
        },
      ],
    },
    {
      name: 'a row without a value is found by neither a condition nor its not',
      edits: [
        {
          file: 'src/query/where.js',
          find: "'(ifnull((' + comparison(columnName(table, where.column), where, params) + '), 0))'",
          put: "'(' + comparison(columnName(table, where.column), where, params) + ')'",
        },
      ],
    },
    {
      name: 'does not escape wildcards',
      edits: [
        {
          file: 'src/query/where.js',
          find: String.raw`value.replace(/[\\%_]/g, '\\$&')`,
          put: 'value',
        },
      ],
    },
  ],
}
