import type { Reference } from './types'

export const bookingConflictsReference: Reference = {
  files: {
    'src/firstTwo.js': `const NONE = Infinity

export class FirstTwoTree {
  constructor(size) {
    this.size = size
    this.lowest = new Float64Array(size + 1).fill(NONE)
    this.second = new Float64Array(size + 1).fill(NONE)
  }

  add(position, index) {
    for (let node = this.size - position; node <= this.size; node += node & -node) {
      if (index < this.lowest[node]) {
        this.second[node] = this.lowest[node]
        this.lowest[node] = index
      } else if (index < this.second[node]) this.second[node] = index
    }
  }

  firstFrom(position, except) {
    let first = NONE
    for (let node = this.size - position; node > 0; node -= node & -node) {
      const candidate = this.lowest[node] === except ? this.second[node] : this.lowest[node]
      if (candidate < first) first = candidate
    }
    return first === NONE ? null : first
  }
}
`,
    'src/conflicts.js': `import { FirstTwoTree } from './firstTwo.js'

function countUpTo(sorted, isBefore) {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (isBefore(sorted[middle])) low = middle + 1
    else high = middle
  }
  return low
}

function groupByRoom(bookings) {
  const rooms = new Map()
  for (const [index, { room }] of bookings.entries()) {
    if (!rooms.has(room)) rooms.set(room, [])
    rooms.get(room).push(index)
  }
  return rooms.values()
}

function solveRoom(bookings, indexes, result) {
  const byFrom = [...indexes].sort((a, b) => bookings[a].from - bookings[b].from)
  const byTo = [...indexes].sort((a, b) => bookings[a].to - bookings[b].to)
  const ends = Float64Array.from(byTo, index => bookings[index].to)
  const placeOfEnd = new Map(byTo.map((index, place) => [index, place]))
  const points = Float64Array.from(
    indexes.filter(index => bookings[index].from === bookings[index].to),
    index => bookings[index].from,
  ).sort()
  const tree = new FirstTwoTree(indexes.length)
  let started = 0

  for (const index of byTo) {
    const { id, from, to } = bookings[index]
    while (started < byFrom.length && bookings[byFrom[started]].from < to) {
      tree.add(placeOfEnd.get(byFrom[started]), byFrom[started])
      started++
    }
    const ended = countUpTo(ends, end => end <= from)
    const isPoint = from === to
    const pointsHere = isPoint ? countUpTo(points, point => point <= from) - countUpTo(points, point => point < from) : 0
    const first = ended < indexes.length ? tree.firstFrom(ended, index) : null
    result[index] = {
      id,
      count: started - (ended - pointsHere) - (isPoint ? 0 : 1),
      first: first === null ? null : bookings[first].id,
    }
  }
}

export function findConflicts(bookings) {
  const result = new Array(bookings.length)
  for (const indexes of groupByRoom(bookings)) solveRoom(bookings, indexes, result)
  return result
}
`,
  },
  wrong: [
    {
      name: 'forgets that bookings of length zero at the same time do not overlap',
      edits: [
        {
          file: 'src/conflicts.js',
          find: '(ended - pointsHere)',
          put: 'ended',
        },
      ],
    },
    {
      name: 'sorts by start and stops at the first later one, still slow when all overlap',
      edits: [
        {
          file: 'src/conflicts.js',
          find: 'export function findConflicts(bookings) {\n  const result = new Array(bookings.length)',
          put: `export function findConflicts(bookings) {
  const sorted = bookings.map((booking, index) => ({ ...booking, index, count: 0, first: Infinity })).sort((a, b) => a.from - b.from)
  for (const [i, a] of sorted.entries()) {
    for (let j = i + 1; j < sorted.length && sorted[j].from < a.to; j++) {
      const b = sorted[j]
      if (a.room !== b.room || a.from >= b.to) continue
      a.count++
      b.count++
      a.first = Math.min(a.first, b.index)
      b.first = Math.min(b.first, a.index)
    }
  }
  return sorted.sort((a, b) => a.index - b.index).map(({ id, count, first }) => ({ id, count, first: bookings[first]?.id ?? null }))
}

function unused(bookings) {
  const result = new Array(bookings.length)`,
        },
      ],
    },
  ],
}
