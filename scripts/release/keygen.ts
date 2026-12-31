import { resolve } from 'node:path'
import { createKeyFile } from './signingKey.ts'

function main(): void {
  const path = process.argv[2]
  if (!path) throw new Error('usage: bun run release:keygen <secret key path>')
  console.log(createKeyFile(resolve(path)))
}

try {
  main()
} catch (error) {
  const alreadyExists = (error as NodeJS.ErrnoException).code === 'EEXIST'
  const message = alreadyExists
    ? 'that file already exists, and it was not changed'
    : (error as Error).message
  console.error(`release:keygen: ${message}`)
  process.exit(1)
}
