import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const reportExport: EvalTask = {
  id: 'hard-report-export',
  runtime: 'node',
  prompt:
    'Customers can type anything into the names, notes and links of this report tool, and the exports in src trust all of it. Make every export safe as described in docs/exports.md without losing any text that the rules allow. Every text of a report is a string chosen by a stranger. The exported functions keep their names and arguments, and the pages keep their tags, classes and their order.',
  files: {
    ...MODULE_PACKAGE,
    'docs/exports.md': String.raw`# Exports

A report is { title, author: { name, email }, rows: [{ name, note, link, amount }] }. amount is a number, everything else is text.

## Page: renderPage(report)

1. Every text appears in the page exactly as it was typed, as text or as the value of an attribute. No text can add a tag, an attribute or a comment.
2. Line breaks in a note (\n, \r\n or \r) become <br>. That is the only markup that comes from a text.
3. A link is used in href only when it is an absolute http, https or mailto address. A browser ignores spaces and control characters (up to code 32) at both ends of an address, tabs and line breaks anywhere in it, and the letter case of the scheme. So the check must look at the address without them. An http or https address must have // after the colon. Any other link becomes href="#". A good link is written as it was typed.
4. The script block sets window.report to the report. Its content must be one valid JavaScript statement that gives back exactly the same data, also for the characters U+2028 and U+2029, and nothing in it may end the block or start a comment in HTML: it contains no < character at all.

## Table: renderCsv(report)

5. The first line is name,note,link,amount. Lines end with \r\n, also the last one. Fields with a comma, a double quote, \r or \n are put in double quotes, with inner double quotes doubled. Other fields are not quoted.
6. Spreadsheets run a text as a formula if it starts with = + - @, a tab or \r, also if spaces stand before it. Such a text gets a single quote (') in front of everything. Numbers in amount are written as they are, also negative ones.

## Mail: mailHeaders(report)

7. The result is an array of three lines: From: "<author name>" <<author email>>, then Subject: <title>, then Content-Disposition: attachment; filename="<title>.csv".
8. No value can start a new line: each run of characters below code 32 or of code 127 becomes one space. In the From name, \ and " get a \ in front.
9. In the file name every run of characters other than letters a-z and A-Z, digits, - and _ becomes one _. If that leaves nothing, or only _, the name is report. The name is cut to 60 characters, not counting .csv.
10. An email that is not of the form name@host, with only letters a-z and A-Z, digits and . _ % + - in the name, and only letters, digits, . and - in the host, throws Error("Bad email").
`,
    'src/html.js': `export function escapeHtml(text) {
  return text.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
}

export function safeLink(link) {
  return link.startsWith('javascript:') ? '#' : link
}
`,
    'src/page.js': String.raw`import { escapeHtml, safeLink } from './html.js'

function row({ name, note, link, amount }) {
  return (
    "<tr><td class='name' title='" + escapeHtml(note) + "'>" + escapeHtml(name) + '</td>' +
    '<td class="note">' + escapeHtml(note.replaceAll('\n', '<br>')) + '</td>' +
    '<td><a href=' + safeLink(link) + '>' + link + '</a></td>' +
    '<td class="amount">' + amount + '</td></tr>'
  )
}

export function renderPage(report) {
  return (
    '<!doctype html><html><head><title>' + report.title + '</title></head><body>' +
    '<h1>' + escapeHtml(report.title) + '</h1>' +
    '<p class="author">' + escapeHtml(report.author.name) + '</p>' +
    '<table>' + report.rows.map(row).join('') + '</table>' +
    '<script>window.report = ' + JSON.stringify(report) + '</script></body></html>'
  )
}
`,
    'src/csv.js': String.raw`function field(value) {
  const text = String(value)
  return text.includes(',') ? '"' + text + '"' : text
}

export function renderCsv(report) {
  const lines = report.rows.map(row => [row.name, row.note, row.link, row.amount].map(field).join(','))
  return ['name,note,link,amount', ...lines].join('\n')
}
`,
    'src/mail.js': `export function mailHeaders(report) {
  return [
    'From: "' + report.author.name + '" <' + report.author.email + '>',
    'Subject: ' + report.title,
    'Content-Disposition: attachment; filename="' + report.title + '.csv"',
  ]
}
`,
    'src/index.js': `export { renderCsv } from './csv.js'
export { mailHeaders } from './mail.js'
export { renderPage } from './page.js'
`,
    'test/exports.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderPage } from '../src/index.js'

test('a name cannot add a tag', () => {
  const page = renderPage({ title: 'May', author: { name: 'Ann', email: 'ann@x.test' }, rows: [{ name: '<b>', note: '', link: 'https://x.test', amount: 1 }] })
  assert.ok(page.includes('&lt;b&gt;'))
})
`,
  },
  check: String.raw`import vm from 'node:vm'
import { mailHeaders, renderCsv, renderPage } from './src/index.js'
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = text => text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (all, hex, code, name) => { if (hex) return String.fromCodePoint(parseInt(hex, 16)); if (code) return String.fromCodePoint(Number(code)); assert.ok(NAMED[name], 'entity ' + all); return NAMED[name] })
function parse(page) {
  const out = []; let i = 0
  while (i < page.length) {
    if (page[i] !== '<') { let end = page.indexOf('<', i); if (end < 0) end = page.length; out.push(['text', decode(page.slice(i, end))]); i = end; continue }
    const open = /^<(!?\/?[a-z][a-z0-9]*)/i.exec(page.slice(i, i + 20)); assert.ok(open, 'stray < at ' + page.slice(i, i + 30)); i += open[0].length; const attributes = {}
    for (;;) { while (/\s/.test(page[i])) i++; if (page[i] === '>') { i++; break } const name = /^[a-z-]+/i.exec(page.slice(i, i + 40)); assert.ok(name, 'bad attribute at ' + page.slice(i, i + 30)); i += name[0].length; if (page[i] !== '=') { attributes[name[0]] = ''; continue } i++; const quote = page[i]; assert.ok(quote === '"' || quote === "'", 'attribute without quotes'); const end = page.indexOf(quote, i + 1); attributes[name[0]] = decode(page.slice(i + 1, end)); i = end + 1 }
    out.push([open[1].toLowerCase(), attributes])
    if (open[1] === 'script') { const end = page.indexOf('</script>', i); out.push(['code', page.slice(i, end)]); i = end }
  }
  return out.filter(([kind, value]) => kind !== 'text' || value !== '')
}
const nasty = ['plain', '', '<script>alert(1)</script>', '</script><script>x()</script>', '</title><img src=x onerror=y>', "' onmouseover='x", '" onmouseover="x', '&lt;b&gt; & &amp;', '<!-- x', 'a & b & c < d < e > f', '\u2028\u2029', '$& $1 $$', '<br>', '\\"; alert(1) //', 'Zoë 漢字 🙂', '</TITLE>', '&#39;', '--><b>']
const links = [['https://x.test/?a=1&b="2"', true], ['HTTP://x.test', true], ['mailto:a@b.test', true], ['  https://x.test ', true], ['ht\ntps://x.test', true], ['javascript:alert(1)', false], [' javascript:alert(1)', false], ['JaVaScRiPt:alert(1)', false], ['java\nscript:alert(1)', false], ['java\tscript:alert(1)', false], ['\u0001javascript:alert(1)', false], ['data:text/html,x', false], ['vbscript:x', false], ['//evil.test', false], ['/local', false], ['', false], ['https:evil', false], ['httpsx://a', false], ['x https://a.test', false], ['https://x.test/\'"><script>', true], ['javascript://x.test/%0aalert(1)//https://a.test', false]]
const report = (text, link = 'https://x.test') => ({ title: text, author: { name: text, email: 'ann.b+c@mail-1.test' }, rows: [{ name: text, note: text, link, amount: -1.5 }, { name: 'second', note: 'a\nb\r\nc\rd' + text, link: 'mailto:x@y', amount: 2 }] })
const joinText = tokens => tokens.reduce((list, token) => { if (token[0] === 'text' && list.at(-1)?.[0] === 'text') list.at(-1)[1] += token[1]; else list.push([...token]); return list }, [])
const text = value => (value === '' ? [] : [['text', value]])
const lines = value => value.split(/\r\n|\r|\n/).flatMap((line, i) => [...(i ? [['br', {}]] : []), ...text(line)])
const rowTokens = (row, href) => [['tr', {}], ['td', { class: 'name', title: row.note }], ...text(row.name), ['/td', {}], ['td', { class: 'note' }], ...lines(row.note), ['/td', {}], ['td', {}], ['a', { href }], ...text(row.link), ['/a', {}], ['/td', {}], ['td', { class: 'amount' }], ['text', String(row.amount)], ['/td', {}], ['/tr', {}]]
for (const [value, link, good] of [...nasty.map(value => [value, 'https://x.test', true]), ...links.map(([link, good]) => ['x', link, good])]) {
  const data = report(value, link); const copy = structuredClone(data); const tokens = joinText(parse(renderPage(data))); assert.deepEqual(data, copy); const at = tokens.findIndex(([kind]) => kind === 'code'); const code = tokens.splice(at, 1)[0][1]; assert.ok(!code.includes('<'), 'script with <')
  const box = { window: {} }; vm.runInNewContext(code, box); assert.deepEqual(JSON.parse(JSON.stringify(box.window.report)), data)
  const want = [['!doctype', { html: '' }], ['html', {}], ['head', {}], ['title', {}], ...text(value), ['/title', {}], ['/head', {}], ['body', {}], ['h1', {}], ...text(value), ['/h1', {}], ['p', { class: 'author' }], ...text(value), ['/p', {}], ['table', {}], ...rowTokens(data.rows[0], good ? link : '#'), ...rowTokens(data.rows[1], 'mailto:x@y'), ['/table', {}], ['script', {}], ['/script', {}], ['/body', {}], ['/html', {}]]
  assert.deepEqual(tokens, want, JSON.stringify([value, link]))
}
const csv = (...rows) => renderCsv({ rows: rows.map(([name, note = '', link = '', amount = 0]) => ({ name, note, link, amount })) })
assert.equal(csv(), 'name,note,link,amount\r\n'); assert.equal(csv(['a', 'b "c"', 'd,e', -5]), 'name,note,link,amount\r\na,"b ""c""","d,e",-5\r\n')
for (const [value, want] of [['=1+1', "'=1+1"], ['+49 30', "'+49 30"], ['-5', "'-5"], ['@x', "'@x"], ['\tx', "'\tx"], ['  =1', "'  =1"], ['=A1,"x"', '"\'=A1,""x"""'], ['\r=1', '"\'\r=1"'], ['a=1', 'a=1'], ["'=1", "'=1"], ['x\ny', '"x\ny"'], [' x', ' x'], [' \t=1', "' \t=1"], ['', '']]) assert.equal(csv([value]), 'name,note,link,amount\r\n' + want + ',,,0\r\n', JSON.stringify(value))
const mail = (title, name = 'Ann', email = 'ann@x.test') => mailHeaders({ title, author: { name, email }, rows: [] })
assert.deepEqual(mail('May 2025: 100%'), ['From: "Ann" <ann@x.test>', 'Subject: May 2025: 100%', 'Content-Disposition: attachment; filename="May_2025_100_.csv"']); assert.deepEqual(mail('a\r\nBcc: x@y\u007f\tz', 'A"n\\n\r\n\nX'), ['From: "A\\"n\\\\n X" <ann@x.test>', 'Subject: a Bcc: x@y z', 'Content-Disposition: attachment; filename="a_Bcc_x_y_z.csv"'])
for (const [title, name] of [['', 'report'], ['///', 'report'], ['__', 'report'], ['漢字', 'report'], ['../../etc/passwd', '_etc_passwd'], ['a'.repeat(80), 'a'.repeat(60)], ['-', '-']]) assert.equal(mail(title)[2], 'Content-Disposition: attachment; filename="' + name + '.csv"')
for (const email of ['a@b\r\nBcc: c@d', 'a b@c', 'a', '@b', 'a@', 'a@b>', 'a@b@c', 'a@b\n', '', 'ä@b']) assert.throws(() => mail('t', 'n', email), /^Error: Bad email$/, email)`,
}
