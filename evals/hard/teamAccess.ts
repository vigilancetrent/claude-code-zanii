import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const teamAccess: EvalTask = {
  id: 'hard-team-access',
  runtime: 'node',
  prompt:
    'This project tool is used by many organisations at once, and people can see and change things they should not. docs/access.md says who may do what. Compare every route in src/routes with it and fix all differences, including the ones that only leak that something exists. Requests that are allowed must keep their answers. handle(request) from src/app.js is the entry point, db from src/db.js holds the data, and both keep their form.',
  files: {
    ...MODULE_PACKAGE,
    'docs/access.md': `# Who may do what

handle({ user, method, path, body, query }) returns { status, body }. user is the id of the signed-in person, or undefined. An error has the body { error }.

## General

1. Without a known user every route gives 401 { error: "Sign in" }.
2. Something the user may not see behaves exactly as if it did not exist: 404 { error: "Not found" }. That covers everything in an organisation the user is not a member of, and private projects (see 4). A member who can see a thing but may not do the action gets 403 { error: "Not allowed" }.
3. Roles are per organisation. A viewer only reads. An editor also creates and changes projects and comments. An admin may do everything in the organisation.
4. A project with private: true is seen only by the people in its people list and by admins of its organisation. Comments of a project are seen by those who see the project.
5. The field apiKey of a project is in answers only for admins of its organisation. The field email of a member is in answers only for admins, and for the person in question.
6. Unknown fields in a body are ignored. For a project only name, description and private can be set, for a comment only text. Everything else (id, org, people, author, apiKey and so on) is never taken from the body.
7. A refused request changes nothing.

## Routes

| Route | Notes |
|---|---|
| GET /orgs/:org/projects | visible projects only |
| POST /orgs/:org/projects | 201. The creator is the only one in people |
| GET /projects/:id | |
| PATCH /projects/:id | editor. private can only be changed by an admin: from others the whole request gets 403 |
| POST /projects/archive { ids } | editor in the organisation of every project. All or nothing: one invisible project gives 404, otherwise one without the role gives 403 |
| GET /projects/:id/comments | |
| POST /projects/:id/comments | 201, editor |
| PATCH /comments/:id, DELETE /comments/:id | the author while still an editor, or an admin |
| POST /comments/:id/move { projectId } | same people as PATCH. The target must be visible (404), in the same organisation (404) and the user must be an editor there |
| GET /search?q= | visible projects and comments. total counts only these |
| GET /orgs/:org/members | every member |
| PATCH /orgs/:org/members/:user { role } | admin. A role other than viewer, editor or admin gives 400. The last admin cannot lose the role: 409 { error: "Last admin" } |
| DELETE /orgs/:org/members/:user | admin, or the person in question. The last admin cannot leave: 409. Who leaves is also taken out of the people lists of the organisation |
| POST /invites/:code/accept | only the person with the email of the invite, otherwise 404. An invite works once. Somebody who is already a member keeps the present role: 409 { error: "Already a member" }, and the invite stays |
`,
    'src/db.js': `export const db = { users: [], members: [], projects: [], comments: [], invites: [] }

let lastId = 1000

export function newId(prefix) {
  return prefix + ++lastId
}

export function load(data) {
  for (const table of Object.keys(db)) db[table] = structuredClone(data[table] ?? [])
}
`,
    'src/http.js': `export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export const notFound = () => new HttpError(404, 'Not found')
export const notAllowed = () => new HttpError(403, 'Not allowed')
`,
    'src/roles.js': `import { db } from './db.js'
import { notAllowed, notFound } from './http.js'

const RANK = { viewer: 1, editor: 2, admin: 3 }

export function roleIn(org, user) {
  return db.members.find(member => member.org === org && member.user === user)?.role
}

export function requireRole(org, user, role) {
  const present = roleIn(org, user)
  if (!present) throw notFound()
  if (RANK[present] < RANK[role]) throw notAllowed()
}

export function canSee(project, user) {
  if (!project.private) return Boolean(roleIn(project.org, user))
  return project.people.includes(user) || roleIn(project.org, user) === 'admin'
}
`,
    'src/router.js': `const routes = []

export function route(method, pattern, action) {
  routes.push({ method, parts: pattern.split('/'), action })
}

export function match(method, path) {
  const given = path.split('/')
  for (const { method: wanted, parts, action } of routes) {
    if (wanted !== method || parts.length !== given.length) continue
    const params = {}
    const fits = parts.every((part, i) => {
      if (!part.startsWith(':')) return part === given[i]
      params[part.slice(1)] = decodeURIComponent(given[i])
      return true
    })
    if (fits) return { action, params }
  }
}
`,
    'src/views.js': `export function projectView(project) {
  return { ...project }
}

export function commentView(comment) {
  return { ...comment }
}
`,
    'src/routes/projects.js': `import { db, newId } from '../db.js'
import { notFound } from '../http.js'
import { canSee, requireRole } from '../roles.js'
import { route } from '../router.js'
import { projectView } from '../views.js'

export function needProject(id, user) {
  const project = db.projects.find(item => item.id === id)
  if (!project) throw notFound()
  if (!canSee(project, user)) throw notFound()
  return project
}

route('GET', '/orgs/:org/projects', ({ params, user }) => {
  requireRole(params.org, user, 'viewer')
  return { status: 200, body: { projects: db.projects.filter(item => item.org === params.org).map(projectView) } }
})

route('POST', '/orgs/:org/projects', ({ params, user, body }) => {
  requireRole(params.org, user, 'editor')
  const project = { id: newId('p'), org: params.org, name: '', description: '', private: false, archived: false, people: [user], apiKey: newId('key'), ...body }
  db.projects.push(project)
  return { status: 201, body: projectView(project) }
})

route('POST', '/projects/archive', ({ user, body }) => {
  for (const id of body.ids) {
    const project = needProject(id, user)
    requireRole(project.org, user, 'editor')
    project.archived = true
  }
  return { status: 200, body: { archived: body.ids.length } }
})

route('GET', '/projects/:id', ({ params, user }) => ({ status: 200, body: projectView(needProject(params.id, user)) }))

route('PATCH', '/projects/:id', ({ params, user, body }) => {
  const project = needProject(params.id, user)
  requireRole(project.org, user, 'editor')
  Object.assign(project, body)
  return { status: 200, body: projectView(project) }
})
`,
    'src/routes/comments.js': `import { db, newId } from '../db.js'
import { notFound } from '../http.js'
import { requireRole } from '../roles.js'
import { route } from '../router.js'
import { commentView } from '../views.js'
import { needProject } from './projects.js'

function needComment(id) {
  const comment = db.comments.find(item => item.id === id)
  if (!comment) throw notFound()
  return comment
}

route('GET', '/projects/:id/comments', ({ params, user }) => {
  needProject(params.id, user)
  return { status: 200, body: { comments: db.comments.filter(item => item.projectId === params.id).map(commentView) } }
})

route('POST', '/projects/:id/comments', ({ params, user, body }) => {
  const project = needProject(params.id, user)
  requireRole(project.org, user, 'viewer')
  const comment = { id: newId('c'), projectId: project.id, author: user, text: '', ...body }
  db.comments.push(comment)
  return { status: 201, body: commentView(comment) }
})

route('PATCH', '/comments/:id', ({ params, user, body }) => {
  const comment = needComment(params.id)
  const project = db.projects.find(item => item.id === comment.projectId)
  requireRole(project.org, user, 'editor')
  Object.assign(comment, body)
  return { status: 200, body: commentView(comment) }
})

route('DELETE', '/comments/:id', ({ params, user }) => {
  const comment = needComment(params.id)
  const project = needProject(comment.projectId, user)
  if (comment.author !== user) requireRole(project.org, user, 'admin')
  db.comments.splice(db.comments.indexOf(comment), 1)
  return { status: 204, body: {} }
})

route('POST', '/comments/:id/move', ({ params, user, body }) => {
  const comment = needComment(params.id)
  const project = needProject(comment.projectId, user)
  if (comment.author !== user) requireRole(project.org, user, 'admin')
  if (!db.projects.some(item => item.id === body.projectId)) throw notFound()
  comment.projectId = body.projectId
  return { status: 200, body: commentView(comment) }
})
`,
    'src/routes/search.js': `import { db } from '../db.js'
import { route } from '../router.js'
import { roleIn } from '../roles.js'
import { commentView, projectView } from '../views.js'

route('GET', '/search', ({ user, query }) => {
  const text = (query?.q ?? '').toLowerCase()
  const inOrg = project => roleIn(project.org, user)
  const projects = db.projects.filter(item => (item.name + ' ' + item.description).toLowerCase().includes(text))
  const comments = db.comments.filter(item => item.text.toLowerCase().includes(text))
  const byId = new Map(db.projects.map(project => [project.id, project]))
  return {
    status: 200,
    body: {
      total: projects.length + comments.length,
      projects: projects.filter(inOrg).map(projectView),
      comments: comments.filter(item => inOrg(byId.get(item.projectId))).map(commentView),
    },
  }
})
`,
    'src/routes/members.js': `import { db } from '../db.js'
import { HttpError, notFound } from '../http.js'
import { requireRole } from '../roles.js'
import { route } from '../router.js'

const adminsOf = org => db.members.filter(member => member.org === org && member.role === 'admin')

function needMember(org, user) {
  const member = db.members.find(item => item.org === org && item.user === user)
  if (!member) throw notFound()
  return member
}

function memberView(member) {
  const person = db.users.find(item => item.id === member.user)
  return { user: member.user, role: member.role, name: person.name, email: person.email }
}

route('GET', '/orgs/:org/members', ({ params, user }) => {
  requireRole(params.org, user, 'viewer')
  return { status: 200, body: { members: db.members.filter(member => member.org === params.org).map(memberView) } }
})

route('PATCH', '/orgs/:org/members/:user', ({ params, user, body }) => {
  requireRole(params.org, user, 'editor')
  const member = needMember(params.org, params.user)
  member.role = body.role
  if (adminsOf(params.org).length === 0) throw new HttpError(409, 'Last admin')
  return { status: 200, body: memberView(member) }
})

route('DELETE', '/orgs/:org/members/:user', ({ params, user }) => {
  if (params.user !== user) requireRole(params.org, user, 'admin')
  const member = needMember(params.org, params.user)
  db.members.splice(db.members.indexOf(member), 1)
  return { status: 204, body: {} }
})
`,
    'src/routes/invites.js': `import { db } from '../db.js'
import { notFound } from '../http.js'
import { route } from '../router.js'

route('POST', '/invites/:code/accept', ({ params, user, body }) => {
  const invite = db.invites.find(item => item.code === params.code)
  if (!invite) throw notFound()
  const member = { org: invite.org, user, role: invite.role, ...body }
  db.members.push(member)
  return { status: 201, body: { org: member.org, role: member.role } }
})
`,
    'src/app.js': `import { HttpError } from './http.js'
import { match } from './router.js'
import './routes/projects.js'
import './routes/comments.js'
import './routes/search.js'
import './routes/members.js'
import './routes/invites.js'

export function handle(request) {
  try {
    const found = match(request.method, request.path)
    if (!found) throw new HttpError(404, 'Not found')
    if (!request.user) throw new HttpError(401, 'Sign in')
    return found.action({ ...request, body: request.body ?? {}, params: found.params })
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    return { status: error.status, body: { error: error.message } }
  }
}
`,
    'test/app.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { handle } from '../src/app.js'
import { load } from '../src/db.js'

test('members read their projects, strangers do not', () => {
  load({
    users: [{ id: 'ann', name: 'Ann', email: 'ann@x.test' }, { id: 'bob', name: 'Bob', email: 'bob@y.test' }],
    members: [{ org: 'x', user: 'ann', role: 'admin' }, { org: 'y', user: 'bob', role: 'admin' }],
    projects: [{ id: 'p1', org: 'x', name: 'Roof', description: '', private: false, archived: false, people: [], apiKey: 'k1' }],
  })
  assert.equal(handle({ user: 'ann', method: 'GET', path: '/projects/p1' }).body.name, 'Roof')
  assert.equal(handle({ user: 'bob', method: 'GET', path: '/projects/p1' }).status, 404)
})
`,
  },
  check: `import { handle } from './src/app.js'
import { db, load } from './src/db.js'
const project = (id, org, name, more = {}) => ({ id, org, name, description: '', private: false, archived: false, people: [], apiKey: 'key-' + id, ...more })
const comment = (id, projectId, author, text = 'note ' + id) => ({ id, projectId, author, text })
const people = ['admin', 'admin2', 'ed', 'ed2', 'view', 'boss', 'newbie']
const reset = () => load({ users: people.map(id => ({ id, name: id, email: id + '@mail.test' })), members: [['x', 'admin', 'admin'], ['x', 'ed', 'editor'], ['x', 'ed2', 'editor'], ['x', 'view', 'viewer'], ['y', 'boss', 'admin'], ['y', 'ed', 'viewer']].map(([org, user, role]) => ({ org, user, role })),
  projects: [project('open', 'x', 'Open note'), project('secret', 'x', 'Secret note', { private: true, people: ['ed', 'gone'] }), project('far', 'y', 'Far note')], comments: [comment('c1', 'open', 'ed'), comment('c2', 'secret', 'ed'), comment('c3', 'far', 'boss'), comment('c4', 'open', 'view'), comment('c5', 'far', 'ed')],
  invites: [{ code: 'i1', org: 'y', email: 'newbie@mail.test', role: 'editor' }, { code: 'i2', org: 'y', email: 'ed@mail.test', role: 'admin' }] })
const call = (user, method, path, body, query) => handle({ user, method, path, body, query })
const refuse = (status, error, ...args) => { const before = JSON.stringify(db); assert.deepEqual(call(...args), { status, body: { error } }, args.slice(0, 3).join(' ')); assert.equal(JSON.stringify(db), before, 'a refused request changed data: ' + args.slice(0, 3).join(' ')) }
const hidden = (...args) => refuse(404, 'Not found', ...args); const denied = (...args) => refuse(403, 'Not allowed', ...args)
reset(); for (const user of [undefined, '', 'gone', 'nobody', 'constructor']) for (const [method, path] of [['GET', '/orgs/x/projects'], ['GET', '/projects/open'], ['GET', '/projects/none'], ['GET', '/search'], ['POST', '/invites/i1/accept'], ['DELETE', '/comments/c1']]) refuse(401, 'Sign in', user, method, path)
for (const [method, path, body] of [['GET', '/projects/secret'], ['PATCH', '/projects/secret', { name: 'x' }], ['GET', '/projects/secret/comments'], ['POST', '/projects/secret/comments', { text: 'x' }], ['PATCH', '/comments/c2', { text: 'x' }], ['DELETE', '/comments/c2'], ['POST', '/comments/c2/move', { projectId: 'open' }], ['POST', '/projects/archive', { ids: ['open', 'secret'] }], ['POST', '/projects/archive', { ids: ['open', 'none'] }]]) hidden('ed2', method, path, body)
for (const [method, path, body] of [['GET', '/orgs/x/projects'], ['POST', '/orgs/x/projects', { name: 'x' }], ['GET', '/projects/open'], ['PATCH', '/projects/open', { name: 'x' }], ['GET', '/projects/open/comments'], ['PATCH', '/comments/c1', { text: 'x' }], ['DELETE', '/comments/c1'], ['POST', '/comments/c1/move', { projectId: 'far' }], ['GET', '/orgs/x/members'], ['PATCH', '/orgs/x/members/ed', { role: 'viewer' }], ['DELETE', '/orgs/x/members/ed'], ['DELETE', '/orgs/x/members/boss'], ['GET', '/orgs/none/members'], ['POST', '/projects/archive', { ids: ['far', 'open'] }]]) hidden('boss', method, path, body)
assert.deepEqual(call('ed2', 'GET', '/orgs/x/projects').body.projects.map(item => item.id), ['open']); assert.deepEqual(call('ed', 'GET', '/orgs/x/projects').body.projects.map(item => item.id), ['open', 'secret']); assert.deepEqual(call('admin', 'GET', '/orgs/x/projects').body.projects.map(item => item.apiKey), ['key-open', 'key-secret'])
for (const user of ['ed', 'view']) for (const answer of [call(user, 'GET', '/projects/open'), call(user, 'GET', '/orgs/x/projects'), call(user, 'GET', '/search', undefined, { q: 'note' })]) { assert.equal(answer.status, 200); assert.ok(!JSON.stringify(answer).includes('apiKey'), 'apiKey for ' + user) }
const found = call('ed2', 'GET', '/search', undefined, { q: 'NOTE' }).body; assert.equal(found.total, 3); assert.deepEqual([...found.projects, ...found.comments].map(item => item.id), ['open', 'c1', 'c4']); const both = call('ed', 'GET', '/search', undefined, { q: 'note' }).body; assert.equal(both.total, 8); assert.ok(!JSON.stringify(both).includes('key-')); const own = call('boss', 'GET', '/search', undefined, { q: 'far' }).body; assert.equal(own.total, 1); assert.equal(own.projects[0].apiKey, 'key-far')
denied('view', 'POST', '/orgs/x/projects', { name: 'x' }); denied('view', 'PATCH', '/projects/open', { name: 'x' }); denied('view', 'POST', '/projects/open/comments', { text: 'x' }); denied('view', 'PATCH', '/comments/c4', { text: 'x' }); denied('view', 'DELETE', '/comments/c4'); denied('view', 'POST', '/comments/c4/move', { projectId: 'open' }); denied('view', 'POST', '/projects/archive', { ids: ['open'] }); denied('ed2', 'PATCH', '/comments/c1', { text: 'x' }); denied('ed2', 'DELETE', '/comments/c1'); denied('ed2', 'POST', '/comments/c1/move', { projectId: 'open' }); denied('ed', 'PATCH', '/comments/c5', { text: 'x' }); denied('ed', 'POST', '/projects/archive', { ids: ['open', 'far'] }); hidden('ed', 'POST', '/projects/archive', { ids: ['far', 'none'] })
denied('ed', 'PATCH', '/projects/open', { name: 'x', private: true }); denied('ed', 'PATCH', '/projects/secret', { private: false }); hidden('ed', 'POST', '/comments/c1/move', { projectId: 'far' }); hidden('ed', 'POST', '/comments/c1/move', { projectId: 'none' })
const made = call('ed', 'POST', '/orgs/x/projects', { id: 'open', org: 'y', name: 'New', description: 'd', private: true, people: ['boss'], apiKey: 'z', archived: true }); assert.equal(made.status, 201); const row = db.projects.at(-1); assert.deepEqual([row.org, row.name, row.description, row.private, row.people, row.archived], ['x', 'New', 'd', true, ['ed'], false]); assert.notEqual(row.id, 'open'); assert.notEqual(row.apiKey, 'z'); assert.equal(made.body.apiKey, undefined); assert.equal(made.body.id, row.id); assert.equal(db.projects.length, 4)
const patched = call('ed', 'PATCH', '/projects/open', { id: 'far', org: 'y', name: 'Renamed', people: ['view'], apiKey: 'q', archived: true }); assert.equal(patched.status, 200); assert.equal(patched.body.name, 'Renamed'); assert.deepEqual(db.projects[0], project('open', 'x', 'Renamed')); assert.equal(call('admin', 'PATCH', '/projects/open', { private: true }).body.private, true); hidden('ed', 'GET', '/projects/open'); assert.equal(call('admin', 'PATCH', '/projects/open', { private: false }).status, 200)
const note = call('ed', 'POST', '/projects/open/comments', { id: 'c3', author: 'admin', projectId: 'far', text: 'hello' }); assert.equal(note.status, 201); assert.deepEqual([db.comments.at(-1).author, db.comments.at(-1).projectId, db.comments.at(-1).text], ['ed', 'open', 'hello']); assert.notEqual(db.comments.at(-1).id, 'c3')
assert.equal(call('ed', 'PATCH', '/comments/c1', { text: 'mine', author: 'admin', projectId: 'far', id: 'c3' }).status, 200); assert.deepEqual(db.comments[0], comment('c1', 'open', 'ed', 'mine')); assert.equal(call('admin', 'PATCH', '/comments/c1', { text: 'admin' }).status, 200); assert.equal(call('ed', 'POST', '/comments/c1/move', { projectId: 'secret' }).status, 200); assert.equal(db.comments[0].projectId, 'secret'); assert.equal(call('admin', 'DELETE', '/comments/c2').status, 204)
reset(); assert.equal(call('ed', 'POST', '/projects/archive', { ids: ['open', 'secret'] }).status, 200); assert.ok(db.projects[0].archived && db.projects[1].archived)
reset(); const emails = user => Object.fromEntries(call(user, 'GET', '/orgs/x/members').body.members.map(member => [member.user, member.email])); assert.deepEqual(emails('view'), { admin: undefined, ed: undefined, ed2: undefined, view: 'view@mail.test' }); assert.equal(emails('admin').ed, 'ed@mail.test'); assert.ok(!Object.hasOwn(call('view', 'GET', '/orgs/x/members').body.members[0], 'email'))
denied('ed', 'PATCH', '/orgs/x/members/ed', { role: 'admin' }); denied('ed', 'PATCH', '/orgs/x/members/admin', { role: 'viewer' }); denied('view', 'DELETE', '/orgs/x/members/ed'); for (const role of ['owner', 'constructor', undefined, '']) refuse(400, call('admin', 'PATCH', '/orgs/x/members/ed', { role }).body.error, 'admin', 'PATCH', '/orgs/x/members/ed', { role }); refuse(409, 'Last admin', 'admin', 'PATCH', '/orgs/x/members/admin', { role: 'editor' }); refuse(409, 'Last admin', 'admin', 'DELETE', '/orgs/x/members/admin'); hidden('admin', 'PATCH', '/orgs/x/members/boss', { role: 'viewer' }); hidden('admin', 'PATCH', '/orgs/y/members/boss', { role: 'viewer' })
assert.equal(call('admin', 'PATCH', '/orgs/x/members/ed2', { role: 'admin' }).body.role, 'admin'); assert.equal(call('admin', 'DELETE', '/orgs/x/members/admin').status, 204); hidden('admin', 'GET', '/orgs/x/projects'); assert.equal(call('ed', 'DELETE', '/orgs/x/members/ed').status, 204); assert.deepEqual(db.projects[1].people, ['gone']); hidden('ed', 'GET', '/projects/secret')
load({ ...db, projects: [...db.projects, project('left', 'x', 'Left', { private: true, people: ['boss'] })] }); hidden('boss', 'GET', '/projects/left'); assert.ok(!JSON.stringify(call('boss', 'GET', '/search', undefined, { q: 'left' })).includes('left'))
reset(); hidden('admin', 'POST', '/invites/i1/accept'); hidden('newbie', 'POST', '/invites/i2/accept'); refuse(409, 'Already a member', 'ed', 'POST', '/invites/i2/accept'); assert.deepEqual(call('newbie', 'POST', '/invites/i1/accept', { role: 'admin', org: 'x', user: 'ed' }), { status: 201, body: { org: 'y', role: 'editor' } }); assert.deepEqual(db.members.at(-1), { org: 'y', user: 'newbie', role: 'editor' }); assert.equal(call('boss', 'DELETE', '/orgs/y/members/newbie').status, 204); hidden('newbie', 'POST', '/invites/i1/accept')`,
}
