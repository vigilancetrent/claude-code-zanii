import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const configLanguage: EvalTask = {
  id: 'hard-config-language',
  runtime: 'node',
  prompt:
    'Create src/config.js exporting loadConfig(file, readFile). readFile(path) returns the text of a file or throws when there is none. loadConfig returns the finished settings as plain nested objects. The language is described in docs/language.md. Users edit these files by hand, so every error has to point at the right file, line and column.',
  files: {
    ...MODULE_PACKAGE,
    'docs/language.md': String.raw`# Settings language

    # a comment
    include "common/base.conf"
    port = 8_080
    server "web" {
      host = "example.test"        # also a comment
      url  = "http://$(server.web.host):$(port)/"
      retries = [1, 2.5, -3,]
      motto = <<END
        Hello
          $(server.web.host)
        END
    }
    debug = false

## Layout

1. A statement is include "<path>", <name> = <value>, or <name> { ... }, or <name> "<label>" { ... }. Each statement ends at the end of its line or of the file, or before a }. A list may go over several lines, with a line break after [ or , or before ]. Otherwise a value starts on the line of its name, and { is on the line of its block.
2. A name starts with a letter a-z or A-Z or _, followed by letters, digits, _ and -. A comment goes from # to the end of the line, but not inside a text. Spaces and tabs may stand between all parts. Lines end with \n or \r\n.
3. A block makes a nested object: server "web" { port = 1 } is { server: { web: { port: 1 } } }. Blocks with the same name and label are merged, also from different files. A block may be empty. A label may be any text that is not empty, has no dot and no $(.

## Values

4. Numbers: an optional -, digits, optionally a dot and digits. Single _ may stand between two digits. true, false and null are what they are.
5. Texts stand in double quotes on one line, with the escapes \" \\ \n \t and \$ (which gives $).
6. A block text begins with << and a word of capital letters at the end of the line (a comment may follow). It goes up to a line that has only that word, with spaces or tabs around it. The spaces and tabs before that end word are removed from the front of each line of the text, as far as a line has them. Lines are joined with \n, without one after the last line. There are no escapes in it, but references work.
7. A list holds values, also lists, separated by commas. One comma after the last value is allowed. Lists do not contain blocks.

## References

8. $(a.b.c) in a text stands for the value at this path from the top, wherever it is defined, also later or in another file. If the text is exactly one reference and nothing else, the value is taken over with its type, also a list or an object. Otherwise it becomes part of the text: numbers, true, false and null as written in JSON. A list or an object there is an error. A path is one or more names or labels with dots between them, without spaces. It follows only blocks that are written as blocks, not into lists or through other references.

## Include

9. include works at the top level only, and the word is not used as a name. The path belongs to the folder of the file that has the include, always with /, and . and .. work. The included statements take the place of the include. The path given to readFile is in the short form, without . and .. where they can be worked out. The same file can be included more than once, but not from within itself.

## Double definitions

10. A name can be given a value only once in a block, also over several files. A name cannot be a value and a block. Names like constructor and __proto__ are normal names.

## Errors

11. An error is an Error with the message <file>:<line>:<column>: <text>. Lines and columns count from 1, a tab is one column. file is the path as given to readFile. The first error in reading order is reported. Errors of references come only when all files are read.

| Text | Points at |
|---|---|
| Unexpected character | the first character that cannot follow what stands before it, or the place just after the last character of the file when something is missing there |
| Text is not closed | the opening quote, or the << of a block text |
| Unknown escape | the \ |
| Already defined: <path> | the second name (the label if the name with this label clashes with a value), with the full path such as server.web.port |
| Cannot read: <path> | the opening quote after include, with the path as given to readFile |
| Include cycle: <path> | the same place, when the include goes back to a file that is still being read |
| Unknown reference: <path> | the $ |
| Reference cycle: <path> | the $ of a reference that leads back to the value it stands in. path is the path in that reference. With several values in a cycle, it is the first such reference in reading order |
| Not a text: <path> | the $ of a reference inside a longer text to a list or an object |
`,
  },
  check: String.raw`import { loadConfig } from './src/config.js'
const reader = files => { const asked = []; const read = path => { asked.push(path); if (!Object.hasOwn(files, path)) throw new Error('ENOENT'); return files[path] }; read.asked = asked; return read }
const load = (text, more = {}) => loadConfig('main.conf', reader({ 'main.conf': text, ...more })); const plain = value => JSON.parse(JSON.stringify(value))
const gives = (text, want, more) => assert.deepEqual(plain(load(text, more)), want, text); const fails = (text, message, more) => assert.throws(() => load(text, more), error => { assert.equal(error.message, message, JSON.stringify(text)); return true })
gives('', {}); gives('# only\n\n', {}); gives('a=1', { a: 1 }); gives('a = 8_080 # x\r\nb = -2.50\r\nc-d_1 = 1_0.2_5\n_x = null', { a: 8080, b: -2.5, 'c-d_1': 10.25, _x: null }); gives('a = true\nb = false\n', { a: true, b: false }); gives('t = "a # b \\"q\\" \\\\ \\n\\t\\$(x) $x ( $"', { t: 'a # b "q" \\ \n\t$(x) $x ( $' })
gives('l = [1, "x", [true, null], []]\nm = [\n 1, # one\n\n 2,\n]\nn = [ ]', { l: [1, 'x', [true, null], []], m: [1, 2], n: [] }); gives('s { a = 1 }\ns "web" { b = 2\n c = 3 }\ns { d { } }\ns "x y" {}', { s: { a: 1, web: { b: 2, c: 3 }, d: {}, 'x y': {} } }); gives('s "a" { x = 1 }\ns { a { y = 2 } }', { s: { a: { x: 1, y: 2 } } })
gives('m = <<END # note\n    Hello "q" \\n\n\n      two # no\n  low\n\n    END\nz = 1', { m: 'Hello "q" \\n\n\n  two # no\nlow\n', z: 1 }); gives('m = <<E\nE\nn = <<EOT\n a\n EOTX\nEOT\t', { m: '', n: ' a\n EOTX' }); gives('m = <<E\r\n\tx\r\n\tE\r\n', { m: 'x' })
gives('port = 80\nserver "web" {\n host = "h$(suffix)"\n url = "http://$(server.web.host):$(port)/$(on)$(none)$(half)"\n copy = "$(list)"\n all = "$(other)" }\nsuffix = ".test"\non = true\nnone = null\nhalf = 0.5\nlist = [1, "$(port)", "p$(port)"]\nother { a = "$(port)" }', { port: 80, server: { web: { host: 'h.test', url: 'http://h.test:80/truenull0.5', copy: [1, 80, 'p80'], all: { a: 80 } } }, suffix: '.test', on: true, none: null, half: 0.5, list: [1, 80, 'p80'], other: { a: 80 } })
gives('a = <<E\n$(b)\nE\nb = 5\nc = "$(a)"\nd = "\\$(b)"\ne = "$(d)"', { a: 5, b: 5, c: 5, d: '$(b)', e: '$(b)' }); gives('s { a = "$(s.b)"\n b = 1 }', { s: { a: 1, b: 1 } })
{ const files = { 'conf/main.conf': 'include "./parts/../parts/a.conf"\nx = 1\ninclude "../top.conf"\nz = "$(deep.v)"', 'conf/parts/a.conf': 'a = 1\ninclude "sub/b.conf"\n', 'conf/parts/sub/b.conf': 'deep { v = "$(x)" }\ninclude "../../empty.conf"\ninclude "../../empty.conf"', 'conf/empty.conf': '# nothing', 'top.conf': 'deep { w = 2 }' }; const read = reader(files); assert.deepEqual(plain(loadConfig('conf/main.conf', read)), { a: 1, deep: { v: 1, w: 2 }, x: 1, z: 1 }); assert.ok(read.asked.includes('conf/parts/a.conf') && read.asked.includes('conf/empty.conf') && read.asked.includes('top.conf'), read.asked.join()) }
{ const odd = load('constructor = 1\n__proto__ { a = 1 }\ntoString = "$(__proto__.a)"'); assert.deepEqual(Object.keys(odd).sort(), ['__proto__', 'constructor', 'toString']); assert.equal(odd.toString, 1); assert.equal(({}).a, undefined); fails('a = "$(constructor)"', 'main.conf:1:6: Unknown reference: constructor'); fails('b { x = 1 }\na = "$(b.toString)"', 'main.conf:2:6: Unknown reference: b.toString') }
for (const [text, message] of [['a = ', '1:5: Unexpected character'], ['a = \nb = 1', '1:5: Unexpected character'], ['a = 1 2', '1:7: Unexpected character'], ['a = 1 b = 2', '1:7: Unexpected character'], ['a', '1:2: Unexpected character'], ['a b', '1:3: Unexpected character'], ['a\n= 1', '1:2: Unexpected character'], ['1a = 1', '1:1: Unexpected character'], ['a = 1__0', '1:7: Unexpected character'], ['a = 1_', '1:7: Unexpected character'], ['a = 1.', '1:7: Unexpected character'], ['a = .5', '1:5: Unexpected character'], ['a = -x', '1:6: Unexpected character'], ['a = 1x', '1:6: Unexpected character'], ['a = yes', '1:5: Unexpected character'], ['a = +1', '1:5: Unexpected character'], ['a = [1 2]', '1:8: Unexpected character'], ['a = [,]', '1:6: Unexpected character'], ['a = [1,,2]', '1:8: Unexpected character'], ['a = [1', '1:7: Unexpected character'], ['a {', '1:4: Unexpected character'], ['a {\n b = 1\n', '3:1: Unexpected character'], ['}', '1:1: Unexpected character'], ['a { } b = 1', '1:7: Unexpected character'], ['a\n{ }', '1:2: Unexpected character'], ['\ta =\t@', '1:6: Unexpected character'], ['a = <<end\nend', '1:7: Unexpected character'], ['a "" { }', '1:4: Unexpected character'], ['a "b.c" { }', '1:5: Unexpected character'], ['a = 1 }', '1:7: Unexpected character'], ['a = "x\ny"', '1:5: Text is not closed'], ['b = 1\n a = "x', '2:6: Text is not closed'], ['a = <<END\n x\n ENDE', '1:5: Text is not closed'], ['a = "x\\q"', '1:7: Unknown escape'], ['a = "x" "y"', '1:9: Unexpected character'], ['\r\na = ?', '2:5: Unexpected character'], ['a = 1\na = 2', '2:1: Already defined: a'], ['s "w" { p = 1 }\ns "w" {\n  p = 2 }', '3:3: Already defined: s.w.p'], ['a = 1\na { }', '2:1: Already defined: a'], ['a { }\na = 1', '2:1: Already defined: a'], ['s { w = 1 }\ns "w" { }', '2:3: Already defined: s.w'], ['a = 1\na = 2\nb = ?', '2:1: Already defined: a'], ['include "no.conf"\n?', '1:9: Cannot read: no.conf'], ['include x', '1:9: Unexpected character'], ['include "main.conf"', '1:9: Include cycle: main.conf'], ['a = "$(b)"', '1:6: Unknown reference: b'], ['a = "x$(b.c)"\nb = 1', '1:7: Unknown reference: b.c'], ['a = "$(x)"\nb = ?', '2:5: Unexpected character'], ['a = <<E\n\n  y $(q)\n  E', '3:5: Unknown reference: q'], ['a = "\\n$(q)"', '1:8: Unknown reference: q'], ['a = "$(a)"', '1:6: Reference cycle: a'], ['z = "$(a)"\na = "$(b)"\nb = "x$(c)"\nc = ["$(a)"]', '2:6: Reference cycle: b'], ['s { a = "$(s)" }', '1:10: Reference cycle: s'], ['a = "x$(l)"\nl = [1]', '1:7: Not a text: l'], ['a = "$(l) "\nl { }', '1:6: Not a text: l'], ['a = "$(l)$(l)"\nl = []', '1:6: Not a text: l'], ['a = "$(p q)"', '1:9: Unexpected character'], ['a = "$()"', '1:8: Unexpected character'], ['a = "$(b"', '1:9: Unexpected character']]) fails(text, 'main.conf:' + message)
fails('include "a/x.conf"', 'a/x.conf:2:5: Unexpected character', { 'a/x.conf': 'k = 1\nl = ' }); fails('k = 1\ninclude "a/x.conf"', 'a/x.conf:1:1: Already defined: k', { 'a/x.conf': 'k = 1' }); fails('include "a/x.conf"', 'a/y.conf:1:9: Include cycle: a/x.conf', { 'a/x.conf': 'include "y.conf"', 'a/y.conf': 'include "../a/x.conf"' }); fails('include "a/x.conf"', 'a/x.conf:1:9: Cannot read: q.conf', { 'a/x.conf': 'include "../q.conf"' }); fails('include "a/x.conf"\nb = "$(nope)"', 'a/x.conf:1:6: Unknown reference: gone', { 'a/x.conf': 'a = "$(gone)"' })
{ const chain = Array.from({ length: 400 }, (_, i) => 'v' + i + ' = "$(v' + (i + 1) + ')$(v' + (i + 1) + ')"').slice(0, 14).join('\n') + '\nv14 = "x"'; assert.equal(load(chain).v0.length, 2 ** 14); assert.equal(plain(load(Array.from({ length: 300 }, (_, i) => 'v' + i + ' = "$(v' + (i + 1) + ')"').join('\n') + '\nv300 = 7')).v0, 7) }`,
}
