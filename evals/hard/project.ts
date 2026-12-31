export const MODULE_PACKAGE = {
  'package.json':
    '{\n  "type": "module",\n  "private": true,\n  "scripts": { "test": "node --test" }\n}\n',
}

export function unchangedFile(name: string, text: string): string {
  return `assert.equal(readFileSync(${JSON.stringify(name)}, 'utf8').replaceAll('\\r', ''), ${JSON.stringify(text)}, ${JSON.stringify(`${name} was changed`)})\n`
}
