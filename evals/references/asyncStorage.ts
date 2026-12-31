import { asyncStorage } from '../hard/asyncStorage'
import type { Reference } from './types'

const { files } = asyncStorage

export const asyncStorageReference: Reference = {
  files: {
    'src/queue.js': `let last = Promise.resolve()

export function inOrder(work) {
  return (...args) => {
    const result = last.then(() => work(...args))
    last = result.catch(() => {})
    return result
  }
}
`,
    'src/ids.js': `import { store } from './store.js'

export async function nextId(kind) {
  const last = (await store.get('counter/' + kind)) ?? 0
  await store.set('counter/' + kind, last + 1)
  return last + 1
}
`,
    'src/repository.js': `import { store } from './store.js'

export class Repository {
  constructor(kind) {
    this.kind = kind
  }

  async all() {
    const keys = await store.keys(this.kind + '/')
    return Promise.all(keys.map(key => store.get(key)))
  }

  find(id) {
    return store.get(this.kind + '/' + id)
  }

  async need(id) {
    const row = await this.find(id)
    if (!row) throw new Error('No ' + this.kind + ': ' + id)
    return row
  }

  async save(row) {
    await store.set(this.kind + '/' + row.id, row)
    return row
  }

  drop(id) {
    return store.remove(this.kind + '/' + id)
  }
}
`,
    'src/activity.js': `import { store } from './store.js'

const listeners = []

export async function onActivity(listener) {
  listeners.push(listener)
}

export async function record(text) {
  const log = await activity()
  log.push(text)
  await store.set('activity', log)
  for (const listener of listeners) await listener(text)
}

export async function activity() {
  return (await store.get('activity')) ?? []
}
`,
    'src/people.js': `import { record } from './activity.js'
import { nextId } from './ids.js'
import { people } from './repositories.js'

export async function addPerson(name) {
  const taken = (await people.all()).some(person => person.name === name)
  if (taken) throw new Error('Name is taken: ' + name)
  const person = await people.save({ id: await nextId('person'), name, active: true })
  await record('person ' + person.id + ' added')
  return person
}

export async function deactivate(id) {
  const person = await people.need(id)
  person.active = false
  await people.save(person)
  await record('person ' + id + ' deactivated')
}

export async function isActive(id) {
  return Boolean((await people.find(id))?.active)
}
`,
    'src/tasks.js': `import { record } from './activity.js'
import { nextId } from './ids.js'
import { isActive } from './people.js'
import { projects, tasks } from './repositories.js'

export async function addTask(projectId, title, needs = []) {
  await projects.need(projectId)
  for (const id of needs) await tasks.need(id)
  const task = await tasks.save({ id: await nextId('task'), projectId, title, needs, done: false, owner: null })
  await record('task ' + task.id + ' added')
  return task
}

export async function assign(taskId, personId) {
  const task = await tasks.need(taskId)
  if (!(await isActive(personId))) throw new Error('Not active: ' + personId)
  await tasks.save({ ...task, owner: personId })
  await record('task ' + taskId + ' assigned')
}

export async function isReady(task) {
  if (task.done) return false
  for (const id of task.needs) if (!(await tasks.need(id)).done) return false
  return true
}

export async function finish(taskId) {
  const task = await tasks.need(taskId)
  if (!(await isReady(task))) throw new Error('Not ready: ' + taskId)
  await tasks.save({ ...task, done: true })
  await record('task ' + taskId + ' finished')
}
`,
    'src/projects.js': `import { record } from './activity.js'
import { nextId } from './ids.js'
import { projects, tasks } from './repositories.js'
import { addTask } from './tasks.js'

export async function addProject(name, titles = []) {
  const project = await projects.save({ id: await nextId('project'), name })
  await record('project ' + project.id + ' added')
  for (const title of titles) await addTask(project.id, title)
  return project
}

export async function removeProject(id) {
  await projects.need(id)
  for (const task of await tasks.all()) if (task.projectId === id) await tasks.drop(task.id)
  await projects.drop(id)
  await record('project ' + id + ' removed')
}
`,
    'src/report.js': `import { people, projects, tasks } from './repositories.js'
import { isReady } from './tasks.js'

const ownerName = async task => (task.owner ? (await people.need(task.owner)).name : 'nobody')

export async function readyTasks(projectId) {
  const lines = []
  for (const task of await tasks.all()) {
    if (task.projectId === projectId && (await isReady(task))) lines.push(task.title + ' (' + (await ownerName(task)) + ')')
  }
  return lines
}

export async function workload() {
  const load = {}
  for (const task of await tasks.all()) {
    if (task.done) continue
    const name = await ownerName(task)
    load[name] = (load[name] ?? 0) + 1
  }
  return load
}

export async function busiestProjects() {
  const allTasks = await tasks.all()
  const openCount = project => allTasks.filter(task => task.projectId === project.id && !task.done).length
  return (await projects.all()).sort((a, b) => openCount(b) - openCount(a) || a.id - b.id).map(project => project.name)
}
`,
    'src/transfer.js': files['src/transfer.js']
      .replace('export function', 'export async function')
      .replaceAll('people.need', 'await people.need')
      .replace('of tasks.all', 'of await tasks.all()')
      .replace('    tasks.save', '    await tasks.save')
      .replace('if (count) record', 'if (count) await record'),
    'src/index.js': `import * as log from './activity.js'
import * as people from './people.js'
import * as projects from './projects.js'
import { inOrder } from './queue.js'
import * as report from './report.js'
import * as tasks from './tasks.js'
import * as transfer from './transfer.js'

export const activity = inOrder(log.activity)
export const onActivity = inOrder(log.onActivity)
export const addPerson = inOrder(people.addPerson)
export const deactivate = inOrder(people.deactivate)
export const addProject = inOrder(projects.addProject)
export const removeProject = inOrder(projects.removeProject)
export const busiestProjects = inOrder(report.busiestProjects)
export const readyTasks = inOrder(report.readyTasks)
export const workload = inOrder(report.workload)
export const addTask = inOrder(tasks.addTask)
export const assign = inOrder(tasks.assign)
export const finish = inOrder(tasks.finish)
export const handOver = inOrder(transfer.handOver)
`,
  },
  wrong: [
    {
      name: 'adds await everywhere but lets calls overlap',
      edits: [
        {
          file: 'src/queue.js',
          find: 'last.then(() => work(...args))',
          put: 'work(...args)',
        },
      ],
    },
    {
      name: 'does not wait for listeners',
      edits: [
        {
          file: 'src/activity.js',
          find: 'await listener(text)',
          put: 'listener(text)',
        },
      ],
    },
  ],
}
