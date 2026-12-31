import type { Reference } from './types'

export const pluginApiReference: Reference = {
  files: {
    'src/host.ts': `import { readdirSync } from 'node:fs'
import { join } from 'node:path'

type Plugin = { name: string; transform: (text: string) => string | Promise<string> }

const LONGEST_MS = 50

async function loadPlugins(): Promise<Plugin[]> {
  const folder = join(import.meta.dirname, 'plugins')
  const plugins: Plugin[] = await Promise.all(readdirSync(folder).map(file => import(join(folder, file))))
  return plugins.sort((a, b) => (a.name < b.name ? -1 : 1))
}

async function transformInTime(plugin: Plugin, text: string): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooSlow = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Too slow: ' + plugin.name)), LONGEST_MS)
  })
  try {
    return await Promise.race([Promise.resolve(plugin.transform(text)), tooSlow])
  } finally {
    clearTimeout(timer)
  }
}

export async function run(text: string): Promise<{ text: string; skipped: string[] }> {
  const skipped: string[] = []
  let current = text
  for (const plugin of await loadPlugins()) {
    try {
      current = await transformInTime(plugin, current)
    } catch {
      skipped.push(plugin.name)
    }
  }
  return { text: current, skipped }
}
`,
    'src/plugins/a.ts': `export const name = 'upper'
export function transform(text: string): string {
  return text.toUpperCase()
}
`,
    'src/plugins/b.ts': `export const name = 'exclaim'
export async function transform(text: string): Promise<string> {
  await new Promise(resolve => setTimeout(resolve, 1))
  return text + '!'
}
`,
    'src/plugins/c.ts': String.raw`export const name = 'reject-digits'
export function transform(text: string): string {
  if (/\d/.test(text)) throw new Error('digits')
  return '[' + text + ']'
}
`,
    'src/plugins/d.ts': `export const name = 'slow-when-long'
export async function transform(text: string): Promise<string> {
  await new Promise(resolve => setTimeout(resolve, text.length > 12 ? 400 : 1))
  return text + '~'
}
`,
    'docs/plugins.md': `# Plugins

A plugin exports a name and a function. The function returns the new text, or a promise for it. A plugin that throws, rejects or needs more than 50 ms is skipped.

\`\`\`ts
export const name = "trim"
export function transform(text: string): string | Promise<string> {
  return text.trim()
}
\`\`\`
`,
  },
  wrong: [
    {
      name: 'does not limit the time of a plugin',
      edits: [
        {
          file: 'src/host.ts',
          find: 'await Promise.race([Promise.resolve(plugin.transform(text)), tooSlow])',
          put: 'await plugin.transform(text)',
        },
      ],
    },
  ],
}
