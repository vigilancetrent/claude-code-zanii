import { reportExport } from '../hard/reportExport'
import type { Reference } from './types'

const { files } = reportExport

export const reportExportReference: Reference = {
  files: {
    'src/html.js': String.raw`const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export function escapeHtml(text) {
  return text.replace(/[&<>"']/g, character => ENTITIES[character])
}

export function escapeLines(text) {
  return text.split(/\r\n|\r|\n/).map(escapeHtml).join('<br>')
}

export function safeLink(link) {
  const address = link.replace(/^[\u0000-\u0020]+/, '').replace(/[\t\r\n]/g, '')
  return /^(https?:\/\/|mailto:)/i.test(address) ? link : '#'
}

export function scriptData(value) {
  return JSON.stringify(value).replace(/[<\u2028\u2029]/g, character => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'))
}
`,
    'src/page.js': files['src/page.js']
      .replace(
        'import { escapeHtml, safeLink }',
        'import { escapeHtml, escapeLines, safeLink, scriptData }',
      )
      .replace(
        "escapeHtml(note.replaceAll('\\n', '<br>'))",
        'escapeLines(note)',
      )
      .replace(
        "'<td><a href=' + safeLink(link) + '>' + link + '</a></td>'",
        `'<td><a href="' + escapeHtml(safeLink(link)) + '">' + escapeHtml(link) + '</a></td>'`,
      )
      .replace(
        "<title>' + report.title + '",
        "<title>' + escapeHtml(report.title) + '",
      )
      .replace('JSON.stringify(report)', 'scriptData(report)'),
    'src/csv.js': String.raw`function field(value) {
  const typed = String(value)
  const isFormula = typeof value === 'string' && /^ *[=+\-@\t\r]/.test(typed)
  const text = isFormula ? "'" + typed : typed
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text
}

export function renderCsv(report) {
  const lines = report.rows.map(row => [row.name, row.note, row.link, row.amount].map(field).join(','))
  return ['name,note,link,amount', ...lines].map(line => line + '\r\n').join('')
}
`,
    'src/mail.js': String.raw`const MAX_NAME_LENGTH = 60
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$/

const oneLine = text => text.replace(/[\u0000-\u001f\u007f]+/g, ' ')

function fileName(title) {
  const name = title.replace(/[^A-Za-z0-9_-]+/g, '_')
  return /^_*$/.test(name) ? 'report' : name.slice(0, MAX_NAME_LENGTH)
}

export function mailHeaders({ title, author }) {
  if (!EMAIL.test(author.email)) throw new Error('Bad email')
  const name = oneLine(author.name).replace(/[\\"]/g, '\\$&')
  return [
    'From: "' + name + '" <' + author.email + '>',
    'Subject: ' + oneLine(title),
    'Content-Disposition: attachment; filename="' + fileName(title) + '.csv"',
  ]
}
`,
  },
  wrong: [
    {
      name: 'does not look for a scheme that is hidden by line breaks',
      edits: [
        {
          file: 'src/html.js',
          find: String.raw`.replace(/[\t\r\n]/g, '')`,
          put: '',
        },
      ],
    },
    {
      name: 'blocks only the javascript scheme',
      edits: [
        {
          file: 'src/html.js',
          find: String.raw`/^(https?:\/\/|mailto:)/i.test(address) ? link : '#'`,
          put: `/^(javascript|data|vbscript):/i.test(address) ? '#' : link`,
        },
      ],
    },
  ],
}
