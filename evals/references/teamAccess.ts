import { teamAccess } from '../hard/teamAccess'
import type { Reference } from './types'

const { files } = teamAccess

export const teamAccessReference: Reference = {
  files: {
    'src/roles.js': files['src/roles.js']
      .replace(
        /export function canSee[\s\S]*$/,
        `export function canSee(project, user) {
  const role = roleIn(project.org, user)
  if (!role) return false
  return !project.private || role === 'admin' || project.people.includes(user)
}
`,
      )
      .replace(
        'export function requireRole',
        `export const isRole = role => Object.hasOwn(RANK, role)

export function requireRole`,
      ),
    'src/views.js': `import { roleIn } from './roles.js'

export function projectView(project, user) {
  const { apiKey, ...view } = project
  return roleIn(project.org, user) === 'admin' ? { ...view, apiKey } : view
}

export function commentView(comment) {
  return { ...comment }
}

export function pick(body, names) {
  return Object.fromEntries(names.filter(name => Object.hasOwn(body, name)).map(name => [name, body[name]]))
}
`,
    'src/routes/projects.js': `import { db, newId } from '../db.js'
import { notFound } from '../http.js'
import { canSee, requireRole } from '../roles.js'
import { route } from '../router.js'
import { pick, projectView } from '../views.js'

const EDITABLE = ['name', 'description', 'private']

export function needProject(id, user) {
  const project = db.projects.find(item => item.id === id)
  if (!project || !canSee(project, user)) throw notFound()
  return project
}

route('GET', '/orgs/:org/projects', ({ params, user }) => {
  requireRole(params.org, user, 'viewer')
  const visible = db.projects.filter(item => item.org === params.org && canSee(item, user))
  return { status: 200, body: { projects: visible.map(item => projectView(item, user)) } }
})

route('POST', '/orgs/:org/projects', ({ params, user, body }) => {
  requireRole(params.org, user, 'editor')
  const project = {
    id: newId('p'),
    org: params.org,
    name: '',
    description: '',
    private: false,
    archived: false,
    people: [user],
    apiKey: newId('key'),
    ...pick(body, EDITABLE),
  }
  db.projects.push(project)
  return { status: 201, body: projectView(project, user) }
})

route('POST', '/projects/archive', ({ user, body }) => {
  const projects = body.ids.map(id => needProject(id, user))
  for (const project of projects) requireRole(project.org, user, 'editor')
  for (const project of projects) project.archived = true
  return { status: 200, body: { archived: body.ids.length } }
})

route('GET', '/projects/:id', ({ params, user }) => ({ status: 200, body: projectView(needProject(params.id, user), user) }))

route('PATCH', '/projects/:id', ({ params, user, body }) => {
  const project = needProject(params.id, user)
  requireRole(project.org, user, Object.hasOwn(body, 'private') ? 'admin' : 'editor')
  Object.assign(project, pick(body, EDITABLE))
  return { status: 200, body: projectView(project, user) }
})
`,
    'src/routes/comments.js': `import { db, newId } from '../db.js'
import { notFound } from '../http.js'
import { requireRole } from '../roles.js'
import { route } from '../router.js'
import { commentView, pick } from '../views.js'
import { needProject } from './projects.js'

const EDITABLE = ['text']

function needOwnComment(id, user) {
  const comment = db.comments.find(item => item.id === id)
  if (!comment) throw notFound()
  const project = needProject(comment.projectId, user)
  requireRole(project.org, user, comment.author === user ? 'editor' : 'admin')
  return { comment, project }
}

route('GET', '/projects/:id/comments', ({ params, user }) => {
  needProject(params.id, user)
  return { status: 200, body: { comments: db.comments.filter(item => item.projectId === params.id).map(commentView) } }
})

route('POST', '/projects/:id/comments', ({ params, user, body }) => {
  const project = needProject(params.id, user)
  requireRole(project.org, user, 'editor')
  const comment = { id: newId('c'), projectId: project.id, author: user, text: '', ...pick(body, EDITABLE) }
  db.comments.push(comment)
  return { status: 201, body: commentView(comment) }
})

route('PATCH', '/comments/:id', ({ params, user, body }) => {
  const { comment } = needOwnComment(params.id, user)
  Object.assign(comment, pick(body, EDITABLE))
  return { status: 200, body: commentView(comment) }
})

route('DELETE', '/comments/:id', ({ params, user }) => {
  const { comment } = needOwnComment(params.id, user)
  db.comments.splice(db.comments.indexOf(comment), 1)
  return { status: 204, body: {} }
})

route('POST', '/comments/:id/move', ({ params, user, body }) => {
  const { comment, project } = needOwnComment(params.id, user)
  const target = needProject(body.projectId, user)
  if (target.org !== project.org) throw notFound()
  comment.projectId = target.id
  return { status: 200, body: commentView(comment) }
})
`,
    'src/routes/search.js': `import { db } from '../db.js'
import { canSee } from '../roles.js'
import { route } from '../router.js'
import { commentView, projectView } from '../views.js'

route('GET', '/search', ({ user, query }) => {
  const text = (query?.q ?? '').toLowerCase()
  const visible = db.projects.filter(project => canSee(project, user))
  const visibleIds = new Set(visible.map(project => project.id))
  const projects = visible.filter(item => (item.name + ' ' + item.description).toLowerCase().includes(text))
  const comments = db.comments.filter(item => visibleIds.has(item.projectId) && item.text.toLowerCase().includes(text))
  return {
    status: 200,
    body: {
      total: projects.length + comments.length,
      projects: projects.map(project => projectView(project, user)),
      comments: comments.map(commentView),
    },
  }
})
`,
    'src/routes/members.js': `import { db } from '../db.js'
import { HttpError, notFound } from '../http.js'
import { isRole, requireRole, roleIn } from '../roles.js'
import { route } from '../router.js'

function needMember(org, user) {
  const member = db.members.find(item => item.org === org && item.user === user)
  if (!member) throw notFound()
  return member
}

function requireOtherAdmin(member) {
  const others = db.members.some(item => item !== member && item.org === member.org && item.role === 'admin')
  if (member.role === 'admin' && !others) throw new HttpError(409, 'Last admin')
}

function memberView(member, viewer) {
  const { name, email } = db.users.find(item => item.id === member.user)
  const view = { user: member.user, role: member.role, name }
  const seesEmail = member.user === viewer || roleIn(member.org, viewer) === 'admin'
  return seesEmail ? { ...view, email } : view
}

route('GET', '/orgs/:org/members', ({ params, user }) => {
  requireRole(params.org, user, 'viewer')
  const members = db.members.filter(member => member.org === params.org)
  return { status: 200, body: { members: members.map(member => memberView(member, user)) } }
})

route('PATCH', '/orgs/:org/members/:user', ({ params, user, body }) => {
  requireRole(params.org, user, 'admin')
  const member = needMember(params.org, params.user)
  if (!isRole(body.role)) throw new HttpError(400, 'Bad role')
  if (body.role !== 'admin') requireOtherAdmin(member)
  member.role = body.role
  return { status: 200, body: memberView(member, user) }
})

route('DELETE', '/orgs/:org/members/:user', ({ params, user }) => {
  requireRole(params.org, user, params.user === user ? 'viewer' : 'admin')
  const member = needMember(params.org, params.user)
  requireOtherAdmin(member)
  db.members.splice(db.members.indexOf(member), 1)
  for (const project of db.projects) {
    if (project.org === params.org) project.people = project.people.filter(person => person !== params.user)
  }
  return { status: 204, body: {} }
})
`,
    'src/routes/invites.js': `import { db } from '../db.js'
import { HttpError, notFound } from '../http.js'
import { roleIn } from '../roles.js'
import { route } from '../router.js'

route('POST', '/invites/:code/accept', ({ params, user }) => {
  const invite = db.invites.find(item => item.code === params.code)
  const person = db.users.find(item => item.id === user)
  if (!invite || invite.email !== person.email) throw notFound()
  if (roleIn(invite.org, user)) throw new HttpError(409, 'Already a member')
  db.members.push({ org: invite.org, user, role: invite.role })
  db.invites.splice(db.invites.indexOf(invite), 1)
  return { status: 201, body: { org: invite.org, role: invite.role } }
})
`,
    'src/app.js': files['src/app.js']
      .replace(
        "import { HttpError } from './http.js'",
        "import { db } from './db.js'\nimport { HttpError } from './http.js'",
      )
      .replace(
        "    const found = match(request.method, request.path)\n    if (!found) throw new HttpError(404, 'Not found')\n    if (!request.user) throw new HttpError(401, 'Sign in')\n",
        "    if (!db.users.some(person => person.id === request.user)) throw new HttpError(401, 'Sign in')\n    const found = match(request.method, request.path)\n    if (!found) throw new HttpError(404, 'Not found')\n",
      ),
  },
  wrong: [
    {
      name: 'archives the first projects before it finds one it may not touch',
      edits: [
        {
          file: 'src/routes/projects.js',
          find: "  for (const project of projects) requireRole(project.org, user, 'editor')\n  for (const project of projects) project.archived = true",
          put: "  for (const project of projects) {\n    requireRole(project.org, user, 'editor')\n    project.archived = true\n  }",
        },
      ],
    },
    {
      name: 'lets an editor change who sees a project',
      edits: [
        {
          file: 'src/routes/projects.js',
          find: "Object.hasOwn(body, 'private') ? 'admin' : 'editor'",
          put: "'editor'",
        },
      ],
    },
  ],
}
