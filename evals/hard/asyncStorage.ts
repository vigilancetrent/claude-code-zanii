import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE, unchangedFile } from './project'

const STORE = `const rows = new Map()
let latency = () => 0

export function useLatency(next) {
  latency = next
}

function later(work) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        resolve(work())
      } catch (error) {
        reject(error)
      }
    }, latency())
  })
}

export const store = {
  get: key => later(() => structuredClone(rows.get(key))),
  set: (key, value) => {
    const copy = structuredClone(value)
    return later(() => void rows.set(key, copy))
  },
  remove: key => later(() => rows.delete(key)),
  keys: prefix => later(() => [...rows.keys()].filter(key => key.startsWith(prefix)).sort()),
}
`

export const asyncStorage: EvalTask = {
  id: 'hard-async-storage',
  runtime: 'node',
  prompt:
    'src/store.js used to be synchronous. It was replaced by a version whose methods return promises, and nothing else in the project was adapted, so the app is broken. Convert all callers. src/store.js must not be changed. Every function that src/index.js exports now returns a promise, and otherwise gives the same results and the same errors (as rejections) as the code would with a synchronous store. Calls may overlap, and every store method can take a different time on each call. The result must be as if each exported function ran completely before the next one that was called, in the order of the calls. One failing call must not stop or fail later ones. A listener given to onActivity is called in the same order as the changes. If a listener returns a promise it is awaited before the call that caused it resolves. A listener may itself call exported functions without awaiting them.',
  files: {
    ...MODULE_PACKAGE,
    'src/store.js': STORE,
    'src/ids.js': `import { store } from './store.js'

export function nextId(kind) {
  const last = store.get('counter/' + kind) ?? 0
  store.set('counter/' + kind, last + 1)
  return last + 1
}
`,
    'src/repository.js': `import { store } from './store.js'

export class Repository {
  constructor(kind) {
    this.kind = kind
  }

  get all() {
    return store.keys(this.kind + '/').map(key => store.get(key))
  }

  find(id) {
    return store.get(this.kind + '/' + id)
  }

  need(id) {
    const row = this.find(id)
    if (!row) throw new Error('No ' + this.kind + ': ' + id)
    return row
  }

  save(row) {
    store.set(this.kind + '/' + row.id, row)
    return row
  }

  drop(id) {
    return store.remove(this.kind + '/' + id)
  }
}
`,
    'src/repositories.js': `import { Repository } from './repository.js'

export const projects = new Repository('project')
export const tasks = new Repository('task')
export const people = new Repository('person')
`,
    'src/activity.js': `import { store } from './store.js'

const listeners = []

export function onActivity(listener) {
  listeners.push(listener)
}

export function record(text) {
  const log = store.get('activity') ?? []
  log.push(text)
  store.set('activity', log)
  listeners.forEach(listener => listener(text))
}

export function activity() {
  return store.get('activity') ?? []
}
`,
    'src/people.js': `import { record } from './activity.js'
import { nextId } from './ids.js'
import { people } from './repositories.js'

export function addPerson(name) {
  const taken = people.all.some(person => person.name === name)
  if (taken) throw new Error('Name is taken: ' + name)
  const person = people.save({ id: nextId('person'), name, active: true })
  record('person ' + person.id + ' added')
  return person
}

export function deactivate(id) {
  const person = people.need(id)
  person.active = false
  people.save(person)
  record('person ' + id + ' deactivated')
}

export function isActive(id) {
  return Boolean(people.find(id)?.active)
}
`,
    'src/tasks.js': `import { record } from './activity.js'
import { nextId } from './ids.js'
import { isActive } from './people.js'
import { projects, tasks } from './repositories.js'

export function addTask(projectId, title, needs = []) {
  projects.need(projectId)
  needs.forEach(id => tasks.need(id))
  const task = tasks.save({ id: nextId('task'), projectId, title, needs, done: false, owner: null })
  record('task ' + task.id + ' added')
  return task
}

export function assign(taskId, personId) {
  const task = tasks.need(taskId)
  if (!isActive(personId)) throw new Error('Not active: ' + personId)
  tasks.save({ ...task, owner: personId })
  record('task ' + taskId + ' assigned')
}

export function isReady(task) {
  return !task.done && task.needs.every(id => tasks.need(id).done)
}

export function finish(taskId) {
  const task = tasks.need(taskId)
  if (!isReady(task)) throw new Error('Not ready: ' + taskId)
  tasks.save({ ...task, done: true })
  record('task ' + taskId + ' finished')
}
`,
    'src/projects.js': `import { record } from './activity.js'
import { nextId } from './ids.js'
import { projects, tasks } from './repositories.js'
import { addTask } from './tasks.js'

export function addProject(name, titles = []) {
  const project = projects.save({ id: nextId('project'), name })
  record('project ' + project.id + ' added')
  titles.forEach(title => addTask(project.id, title))
  return project
}

export function removeProject(id) {
  projects.need(id)
  tasks.all.filter(task => task.projectId === id).forEach(task => tasks.drop(task.id))
  projects.drop(id)
  record('project ' + id + ' removed')
}
`,
    'src/report.js': `import { people, projects, tasks } from './repositories.js'
import { isReady } from './tasks.js'

const ownerName = task => (task.owner ? people.need(task.owner).name : 'nobody')

export function readyTasks(projectId) {
  return tasks.all
    .filter(task => task.projectId === projectId && isReady(task))
    .map(task => task.title + ' (' + ownerName(task) + ')')
}

export function workload() {
  return tasks.all.reduce((load, task) => {
    if (!task.done) load[ownerName(task)] = (load[ownerName(task)] ?? 0) + 1
    return load
  }, {})
}

export function busiestProjects() {
  const openCount = project => tasks.all.filter(task => task.projectId === project.id && !task.done).length
  return projects.all.sort((a, b) => openCount(b) - openCount(a) || a.id - b.id).map(project => project.name)
}
`,
    'src/transfer.js': `import { record } from './activity.js'
import { people, tasks } from './repositories.js'

export function handOver(fromId, toId) {
  const from = people.need(fromId)
  const to = people.need(toId)
  let count = 0
  for (const task of tasks.all) {
    if (task.owner !== from.id || task.done) continue
    tasks.save({ ...task, owner: to.id })
    count++
  }
  if (count) record(count + ' tasks from ' + from.name + ' to ' + to.name)
  return count
}
`,
    'src/index.js': `export { activity, onActivity } from './activity.js'
export { addPerson, deactivate } from './people.js'
export { addProject, removeProject } from './projects.js'
export { busiestProjects, readyTasks, workload } from './report.js'
export { addTask, assign, finish } from './tasks.js'
export { handOver } from './transfer.js'
`,
  },
  check: `import { useLatency } from './src/store.js'
import * as app from './src/index.js'
const { activity, addPerson, addProject, addTask, assign, busiestProjects, deactivate, finish, handOver, onActivity, readyTasks, removeProject, workload } = app
let seed = 11; const random = limit => { seed = (seed * 48271) % 2147483647; return seed % limit }
const guard = setTimeout(() => { console.error('Error: a call never ended'); process.exit(1) }, 40000)
useLatency(() => random(3))
const message = promise => promise.then(value => ({ value }), error => error.message)
const [ann, taken, bob, home] = await Promise.all([addPerson('Ann'), message(addPerson('Ann')), addPerson('Bob'), addProject('Home', ['paint', 'clean'])])
assert.deepEqual(ann, { id: 1, name: 'Ann', active: true }); assert.equal(taken, 'Name is taken: Ann'); assert.equal(bob.id, 2); assert.deepEqual(home, { id: 1, name: 'Home' })
assert.deepEqual(await activity(), ['person 1 added', 'person 2 added', 'project 1 added', 'task 1 added', 'task 2 added'])
assert.equal(await message(addTask(1, 'move in', [1, 99])), 'No task: 99'); assert.equal(await message(addTask(7, 'x')), 'No project: 7')
const mixed = await Promise.all([addTask(1, 'move in', [1, 2]), assign(1, 1), message(finish(3)), readyTasks(1), finish(1), finish(2), readyTasks(1), assign(3, 2), workload(), message(assign(3, 9)), message(finish(1))])
assert.equal(mixed[0].id, 3, 'a failed add uses no id'); assert.equal(mixed[2], 'Not ready: 3'); assert.deepEqual(mixed[3], ['paint (Ann)', 'clean (nobody)']); assert.deepEqual(mixed[6], ['move in (nobody)']); assert.deepEqual(mixed[8], { Bob: 1 }); assert.equal(mixed[9], 'Not active: 9'); assert.equal(mixed[10], 'Not ready: 1')
const [, late, count] = await Promise.all([deactivate(1), message(assign(3, 1)), handOver(2, 1)]); assert.equal(late, 'Not active: 1'); assert.equal(count, 1); assert.equal(await handOver(2, 1), 0); assert.deepEqual(await workload(), { Ann: 1 })
const many = await Promise.all(Array.from({ length: 15 }, (_, i) => addTask(1, 't' + i))); assert.deepEqual(many.map(task => task.id), Array.from({ length: 15 }, (_, i) => i + 4))
const [garden, , order, , after] = await Promise.all([addProject('Garden', ['dig']), addProject('Empty'), busiestProjects(), removeProject(1), busiestProjects()]); assert.equal(garden.id, 2); assert.deepEqual(order, ['Home', 'Garden', 'Empty']); assert.deepEqual(after, ['Garden', 'Empty']); assert.deepEqual(await workload(), { nobody: 1 }); assert.equal(await message(removeProject(1)), 'No project: 1')
const log = await activity(); assert.equal(log.at(-1), 'project 1 removed')
const heard = []; let inner; onActivity(async text => { await new Promise(resolve => setTimeout(resolve, random(4))); heard.push(text) })
onActivity(text => { if (text === 'person 3 added') inner = addPerson('Dora') })
const names = await Promise.all([addPerson('Cleo').then(() => assert.ok(heard.includes('person 3 added'), 'listener is awaited')), addTask(2, 'plant'), addTask(2, 'water')]); assert.equal(names.length, 3)
assert.equal((await inner).id, 4); assert.deepEqual(heard, ['person 3 added', 'task 20 added', 'task 21 added', 'person 4 added']); assert.deepEqual((await activity()).slice(-4), heard)
clearTimeout(guard)
${unchangedFile('src/store.js', STORE)}`,
}
