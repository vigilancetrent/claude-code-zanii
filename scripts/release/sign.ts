import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'
import { MANIFEST_FORMAT, type ReleaseManifest } from './manifest.ts'
import { KEY_FILE_VARIABLE, loadSigningKey, toBase64Url } from './signingKey.ts'

function assertManifestCanBeSigned(bytes: Uint8Array): void {
  const manifest: ReleaseManifest = JSON.parse(new TextDecoder().decode(bytes))
  if (manifest.format !== MANIFEST_FORMAT) {
    throw new Error('this file is not a release manifest')
  }
  if (!manifest.git_clean) {
    throw new Error('the manifest was made with uncommitted changes')
  }
}

function main(): void {
  const manifestPath = process.argv[2]
  if (!manifestPath) {
    throw new Error('usage: bun run release:sign <manifest.json>')
  }
  const { publicKey, secretKey } = loadSigningKey(
    process.env[KEY_FILE_VARIABLE],
  )
  const manifestBytes = new Uint8Array(readFileSync(resolve(manifestPath)))
  assertManifestCanBeSigned(manifestBytes)
  const signature = ml_dsa87.sign(manifestBytes, secretKey)
  const signaturePath = `${resolve(manifestPath)}.sig`
  writeFileSync(signaturePath, `${toBase64Url(signature)}\n`)
  console.log(`Wrote ${signaturePath}`)
  console.log(`Public key: ${toBase64Url(publicKey)}`)
}

try {
  main()
} catch (error) {
  console.error(`release:sign: ${(error as Error).message}`)
  process.exit(1)
}
