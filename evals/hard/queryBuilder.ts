import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const queryBuilder: EvalTask = {
  id: 'hard-query-builder',
  runtime: 'node',
  prompt:
    'The query builder in src/query puts parts of a request straight into SQL, and one customer could read the rows of another. Repair it so that it follows docs/query.md completely. The statements run on SQLite with node:sqlite, as db.prepare(sql).all(...params) or .run(...params). Everything in a request (where, orderBy, fields, changes and so on) comes from outside and can have any shape that JSON can have. src/schema.js is right and must not change. The exported functions keep their names and arguments.',
  files: {
    ...MODULE_PACKAGE,
    'docs/query.md': `# Query builder

buildSelect(table, tenant, request), buildUpdate(table, tenant, changes, where) and buildInsert(table, tenant, values) return { sql, params }.

1. Values are only in params, never in the text of the statement. That includes numbers, and also limit and offset.
2. Table and column names come only from src/schema.js. A name that is not there throws Error("Unknown table: <name>") or Error("Unknown column: <name>"). Columns marked secret behave as if they were not there, in every place, also in where and orderBy.
3. Every statement only touches rows of the given tenant, whatever the request contains. The column tenant can be read and filtered, but not changed or inserted by a request: that throws Error("Read only column: tenant"). The same holds for id in an update.
4. where is a condition or left out. A condition is { and: [...] }, { or: [...] }, { not: condition } or { column, op, value }. An empty and is true, an empty or is false. Anything else throws Error("Bad condition").
5. Operators: eq, ne, lt, lte, gt, gte, contains, startsWith, in. Another one throws Error("Unknown operator: <op>").
6. eq with null finds rows without a value. ne finds all rows that eq does not find, so ne "x" also finds rows without a value, and ne null finds rows with one. not turns a condition around in the same way: a row is found by exactly one of a condition and its not, also when the column has no value.
7. contains and startsWith take the text literally, with no wildcards, and ignore upper and lower case for the letters a-z. The value must be a string.
8. in takes an array, also an empty one, and null in it finds rows without a value.
9. Values are strings, finite numbers, booleans (stored as 1 and 0) or null, otherwise Error("Bad value") is thrown. The operators lt, lte, gt and gte do not take null.
10. fields is an array of columns. Left out or empty it means all columns that are not secret, in the order of the schema. The result has exactly these columns, each once.
11. orderBy is an array of { column, direction } with direction asc or desc, asc when left out. Anything else throws Error("Bad direction"). Rows that are equal in all of them are in ascending order of id. Rows without a value come last in both directions.
12. limit is a whole number from 1 to 100, 50 when left out. offset is a whole number from 0, 0 when left out. Otherwise Error("Bad limit") or Error("Bad offset") is thrown.
13. An update without a where, or without any change, throws Error("Nothing to update"). An insert always sets the tenant.
`,
    'src/schema.js': `export const schema = {
  contacts: {
    id: {},
    tenant: {},
    name: {},
    email: {},
    age: {},
    vip: {},
    password_hash: { secret: true },
  },
  notes: { id: {}, tenant: {}, contact: {}, text: {} },
}
`,
    'src/query/names.js': `import { schema } from '../schema.js'

export function tableName(table) {
  if (!schema[table]) throw new Error('Unknown table: ' + table)
  return table
}

export function columnName(table, column) {
  if (!schema[table][column.split(' ')[0]]) throw new Error('Unknown column: ' + column)
  return column
}

export function allColumns(table) {
  return Object.keys(schema[table])
}
`,
    'src/query/where.js': `import { columnName } from './names.js'

const OPERATORS = { eq: '=', ne: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=' }

export function condition(table, where, params) {
  if (where.and) return where.and.map(part => condition(table, part, params)).join(' AND ')
  if (where.or) return where.or.map(part => condition(table, part, params)).join(' OR ')
  if (where.not) return 'NOT ' + condition(table, where.not, params)
  const column = columnName(table, where.column)
  if (where.op === 'contains') return column + " LIKE '%" + where.value.replaceAll("'", "''") + "%'"
  if (where.op === 'startsWith') return column + " LIKE '" + where.value.replaceAll("'", "''") + "%'"
  if (where.op === 'in') return column + ' IN (' + where.value.map(value => JSON.stringify(value)).join(', ') + ')'
  if (!OPERATORS[where.op]) throw new Error('Unknown operator: ' + where.op)
  params.push(where.value)
  return column + ' ' + OPERATORS[where.op] + ' ?'
}
`,
    'src/query/order.js': `import { columnName } from './names.js'

export function orderClause(table, orderBy = []) {
  if (orderBy.length === 0) return ''
  return ' ORDER BY ' + orderBy.map(({ column, direction }) => columnName(table, column) + ' ' + (direction ?? 'asc')).join(', ')
}

export function pageClause({ limit = 50, offset = 0 }) {
  return ' LIMIT ' + limit + ' OFFSET ' + offset
}
`,
    'src/query/index.js': `import { allColumns, columnName, tableName } from './names.js'
import { orderClause, pageClause } from './order.js'
import { condition } from './where.js'

export function buildSelect(table, tenant, request = {}) {
  const params = []
  const fields = request.fields ?? allColumns(tableName(table))
  let sql = 'SELECT ' + fields.join(', ') + ' FROM ' + tableName(table) + ' WHERE '
  if (request.where) sql += condition(table, request.where, params) + ' AND '
  params.push(tenant)
  sql += 'tenant = ?' + orderClause(table, request.orderBy) + pageClause(request)
  return { sql, params }
}

export function buildUpdate(table, tenant, changes, where) {
  const params = []
  const sets = Object.entries(changes).map(([column, value]) => {
    params.push(value)
    return columnName(table, column) + ' = ?'
  })
  const filter = where ? condition(table, where, params) + ' AND ' : ''
  params.push(tenant)
  return { sql: 'UPDATE ' + tableName(table) + ' SET ' + sets.join(', ') + ' WHERE ' + filter + 'tenant = ?', params }
}

export function buildInsert(table, tenant, values) {
  const row = { tenant, ...values }
  const columns = Object.keys(row).map(column => columnName(table, column))
  return {
    sql: 'INSERT INTO ' + tableName(table) + ' (' + columns.join(', ') + ') VALUES (' + columns.map(() => '?').join(', ') + ')',
    params: Object.values(row),
  }
}
`,
    'test/query.test.js': `import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { buildInsert, buildSelect } from '../src/query/index.js'

test('insert and select', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, tenant TEXT, contact INTEGER, text TEXT)')
  const insert = buildInsert('notes', 't1', { contact: 1, text: 'call back' })
  db.prepare(insert.sql).run(...insert.params)
  const select = buildSelect('notes', 't1', { fields: ['text'], where: { column: 'contact', op: 'eq', value: 1 } })
  assert.equal(db.prepare(select.sql).all(...select.params)[0].text, 'call back')
})
`,
  },
  check: String.raw`import { DatabaseSync } from 'node:sqlite'
import { buildInsert, buildSelect, buildUpdate } from './src/query/index.js'
const db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE contacts (id INTEGER PRIMARY KEY, tenant TEXT, name TEXT, email TEXT, age INTEGER, vip INTEGER, password_hash TEXT); CREATE TABLE notes (id INTEGER PRIMARY KEY, tenant TEXT, contact INTEGER, text TEXT)')
const add = db.prepare('INSERT INTO contacts VALUES (?, ?, ?, ?, ?, ?, ?)')
for (const row of [[1, 'a', 'Ann', 'ann@x', 30, 1, 'h1'], [2, 'a', 'Bob_50%', null, null, 0, 'h2'], [3, 'a', "O'Neil", 'o@x', 41, null, 'h3'], [4, 'a', 'ann\\two', null, 30, 1, 'h4'], [5, 'a', 'Zed "z"', 'z@x', 5, 0, 'h5'], [6, 'b', 'Ann', 'ann@b', 30, 1, 'h6'], [7, 'b', 'Other', null, null, null, 'h7']]) add.run(...row)
const select = (request, table = 'contacts', tenant = 'a') => { const { sql, params } = buildSelect(table, tenant, request); return db.prepare(sql).all(...params) }
const ids = (where, more = {}) => select({ fields: ['id'], where, orderBy: [{ column: 'id' }], ...more }).map(row => row.id)
const is = (column, op, value) => ({ column, op, value }); const ALL = [1, 2, 3, 4, 5]
for (const [where, want] of [[is('name', 'eq', 'Ann'), [1]], [is('age', 'eq', null), [2]], [is('email', 'ne', 'ann@x'), [2, 3, 4, 5]], [is('email', 'ne', null), [1, 3, 5]], [is('age', 'ne', 30), [2, 3, 5]], [is('age', 'lt', 41), [1, 4, 5]], [is('age', 'gte', 30), [1, 3, 4]], [is('age', 'lte', 30), [1, 4, 5]], [is('age', 'gt', 30), [3]], [is('vip', 'eq', true), [1, 4]], [is('vip', 'ne', false), [1, 3, 4]], [is('name', 'contains', 'ANN'), [1, 4]], [is('name', 'contains', '%'), [2]], [is('name', 'contains', '_'), [2]], [is('name', 'contains', '\\'), [4]], [is('name', 'contains', "'"), [3]], [is('name', 'startsWith', 'a_'), []], [is('name', 'startsWith', 'ann\\'), [4]], [is('name', 'startsWith', 'o'), [3]], [is('name', 'contains', ''), ALL], [is('email', 'contains', ''), [1, 3, 5]], [is('id', 'in', [1, 3, 6]), [1, 3]], [is('id', 'in', []), []], [is('age', 'in', [null, 5]), [2, 5]], [is('age', 'in', [null]), [2]], [is('vip', 'in', [true]), [1, 4]], [is('name', 'in', ["O'Neil", 'Zed "z"']), [3, 5]], [{ and: [] }, ALL], [{ or: [] }, []], [undefined, ALL], [{ or: [is('id', 'eq', 1), is('tenant', 'eq', 'b')] }, [1]], [is('tenant', 'eq', 'b'), []], [is('tenant', 'ne', 'a'), []], [{ and: [{ or: [is('id', 'eq', 1), is('id', 'eq', 2)] }, { or: [is('id', 'eq', 2), is('id', 'eq', 3)] }] }, [2]], [{ not: { or: [is('id', 'eq', 1), is('id', 'eq', 2)] } }, [3, 4, 5]], [is('name', 'eq', "x' OR 1=1 --"), []]]) {
  assert.deepEqual(ids(where), want, JSON.stringify(where)); if (where) assert.deepEqual(ids({ not: where }), ALL.filter(id => !want.includes(id)), 'not ' + JSON.stringify(where)); if (where) assert.deepEqual(ids({ not: { not: where } }), want, 'not not ' + JSON.stringify(where))
}
const bad = (work, text) => assert.throws(work, error => { assert.equal(error.message, text); return true })
for (const column of ['password_hash', 'id; DROP TABLE contacts', 'id desc', 'id ', '1', 'constructor', '__proto__', 'toString', 'rowid', '', 'ID"']) { const text = 'Unknown column: ' + column; bad(() => buildSelect('contacts', 'a', { where: is(column, 'eq', 1) }), text); bad(() => buildSelect('contacts', 'a', { orderBy: [{ column }] }), text); bad(() => buildSelect('contacts', 'a', { fields: [column] }), text); bad(() => buildUpdate('contacts', 'a', JSON.parse('{' + JSON.stringify(column) + ':1}'), is('id', 'eq', 1)), text); bad(() => buildInsert('contacts', 'a', JSON.parse('{' + JSON.stringify(column) + ':1}')), text) }
for (const table of ['users', 'contacts, notes', 'constructor', '__proto__']) { bad(() => buildSelect(table, 'a', {}), 'Unknown table: ' + table); bad(() => buildInsert(table, 'a', {}), 'Unknown table: ' + table); bad(() => buildUpdate(table, 'a', { id: 1 }, is('id', 'eq', 1)), 'Unknown table: ' + table) }
for (const column of [['id'], 1, { a: 1 }, null]) assert.throws(() => buildSelect('contacts', 'a', { where: is(column, 'eq', 1) }), /Unknown column|Bad condition/)
for (const op of ['like', 'constructor', '= 1 OR 1', 'toString', 'EQ']) bad(() => buildSelect('contacts', 'a', { where: is('id', op, 1) }), 'Unknown operator: ' + op)
for (const where of [{}, [], 'id = 1', 5, true, { and: 'x' }, { or: { 0: 1 } }, { and: [null] }, { not: [] }, { not: 'x' }, { and: [{}] }, null]) bad(() => buildSelect('contacts', 'a', { where }), 'Bad condition')
for (const where of [is('id', 'eq', {}), is('id', 'eq', [1]), is('id', 'eq', undefined), is('age', 'lt', null), is('age', 'gte', null), is('name', 'contains', 5), is('name', 'contains', null), is('name', 'startsWith', ['a']), is('id', 'in', 'abc'), is('id', 'in', [[1]]), is('id', 'in', null), is('id', 'eq', NaN), is('id', 'eq', Infinity)]) bad(() => buildSelect('contacts', 'a', { where }), 'Bad value')
for (const direction of ['desc; DROP TABLE contacts', 'DESC, id', '', 'up', null, 1]) bad(() => buildSelect('contacts', 'a', { orderBy: [{ column: 'id', direction }] }), 'Bad direction')
for (const limit of [0, -1, 101, 1.5, '10', '1; DROP TABLE contacts', null, NaN]) bad(() => buildSelect('contacts', 'a', { limit }), 'Bad limit'); for (const offset of [-1, 1.5, '1', null]) bad(() => buildSelect('contacts', 'a', { offset }), 'Bad offset')
assert.deepEqual(ids(undefined, { limit: 2, offset: 1 }), [2, 3]); assert.deepEqual(select({ fields: ['id'], orderBy: [{ column: 'age', direction: 'desc' }] }).map(row => row.id), [3, 1, 4, 5, 2]); assert.deepEqual(select({ fields: ['id'], orderBy: [{ column: 'age' }] }).map(row => row.id), [5, 1, 4, 3, 2]); assert.deepEqual(select({ fields: ['id'], orderBy: [{ column: 'age' }, { column: 'id', direction: 'desc' }] }).map(row => row.id), [5, 4, 1, 3, 2]); assert.deepEqual(select({}).map(row => row.id), ALL)
for (const request of [undefined, {}, { fields: [] }]) assert.deepEqual(Object.keys(select(request)[0]), ['id', 'tenant', 'name', 'email', 'age', 'vip']); assert.deepEqual(Object.keys(select({ fields: ['name', 'id', 'name'] })[0]), ['name', 'id'])
const long = buildSelect('contacts', 'tenant-x', { where: { and: [is('age', 'gt', 98765), is('name', 'contains', 'needle'), is('id', 'in', [43210])] }, limit: 77, offset: 66 }); assert.doesNotMatch(long.sql, /tenant-x|98765|needle|43210|77|66/)
const run = ({ sql, params }) => db.prepare(sql).run(...params).changes; const tables = () => JSON.stringify(db.prepare('SELECT * FROM contacts ORDER BY id').all()); const before = tables()
bad(() => buildUpdate('contacts', 'a', { name: 'x' }), 'Nothing to update'); bad(() => buildUpdate('contacts', 'a', {}, is('id', 'eq', 1)), 'Nothing to update'); bad(() => buildUpdate('contacts', 'a', { tenant: 'b' }, is('id', 'eq', 1)), 'Read only column: tenant'); bad(() => buildUpdate('contacts', 'a', { id: 9 }, is('id', 'eq', 1)), 'Read only column: id'); bad(() => buildInsert('contacts', 'a', { tenant: 'b' }), 'Read only column: tenant'); bad(() => buildUpdate('contacts', 'a', { name: { x: 1 } }, is('id', 'eq', 1)), 'Bad value'); bad(() => buildInsert('contacts', 'a', { name: [1] }), 'Bad value')
assert.equal(run(buildUpdate('contacts', 'a', { name: 'x' }, { or: [is('id', 'eq', 6), is('tenant', 'eq', 'b')] })), 0); assert.equal(tables(), before); assert.equal(run(buildUpdate('contacts', 'a', { vip: false, email: null }, { or: [is('id', 'eq', 1), is('id', 'eq', 6)] })), 1); assert.deepEqual({ ...db.prepare('SELECT vip, email FROM contacts WHERE id = 1').get() }, { vip: 0, email: null }); assert.equal(db.prepare('SELECT vip FROM contacts WHERE id = 6').get().vip, 1)
run(buildInsert('contacts', 'b', { id: 50, name: "x'); DROP TABLE notes; --", vip: true })); assert.deepEqual({ ...db.prepare('SELECT tenant, name, vip FROM contacts WHERE id = 50').get() }, { tenant: 'b', name: "x'); DROP TABLE notes; --", vip: 1 }); run(buildInsert('notes', 'c', {})); assert.equal(db.prepare('SELECT tenant FROM notes').get().tenant, 'c')`,
}
