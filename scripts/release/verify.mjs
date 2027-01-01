#!/usr/bin/env node
import { createHash, createPublicKey, verify } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { parseArgs } from 'node:util'

const MANIFEST_FORMAT = 'ccz-release-manifest'
const MANIFEST_VERSION = 1
const REQUIRED_KINDS = ['package', 'parts_list']

const OPTIONS = {
  tarball: { type: 'string' },
  manifest: { type: 'string' },
  signature: { type: 'string' },
  'public-key': { type: 'string' },
}

function joinOptionsWithTheirValues(args) {
  const joined = []
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]
    const isOptionWithSeparateValue =
      argument.startsWith('--') &&
      Object.hasOwn(OPTIONS, argument.slice(2)) &&
      index + 1 < args.length
    if (!isOptionWithSeparateValue) {
      joined.push(argument)
      continue
    }
    index++
    joined.push(`${argument}=${args[index]}`)
  }
  return joined
}

function readOptions() {
  const { values } = parseArgs({
    args: joinOptionsWithTheirValues(process.argv.slice(2)),
    options: OPTIONS,
  })
  if (!values.tarball || !values.manifest || !values['public-key']) {
    throw new Error(
      'usage: node verify.mjs --tarball <file> --manifest <file> --public-key <file or text> [--signature <file>]',
    )
  }
  return {
    tarballPath: values.tarball,
    manifestPath: values.manifest,
    signaturePath: values.signature ?? `${values.manifest}.sig`,
    publicKey: values['public-key'],
  }
}

function loadPublicKey(fileOrText) {
  const text = existsSync(fileOrText)
    ? readFileSync(fileOrText, 'utf8')
    : fileOrText
  return createPublicKey({
    format: 'jwk',
    key: { kty: 'AKP', alg: 'ML-DSA-87', pub: text.trim() },
  })
}

function readSignedManifest({ manifestPath, signaturePath, publicKey }) {
  const bytes = readFileSync(manifestPath)
  const signature = Buffer.from(
    readFileSync(signaturePath, 'utf8').trim(),
    'base64url',
  )
  if (!verify(null, bytes, loadPublicKey(publicKey), signature)) {
    throw new Error('the signature does not match the manifest and this key')
  }
  const manifest = JSON.parse(bytes.toString('utf8'))
  if (
    manifest.format !== MANIFEST_FORMAT ||
    manifest.manifest_version !== MANIFEST_VERSION
  ) {
    throw new Error('this is not a release manifest this script knows')
  }
  return manifest
}

function checkFile(entry, path) {
  if (!existsSync(path)) throw new Error(`${entry.name} is missing`)
  const hash = createHash('sha256').update(readFileSync(path)).digest('hex')
  if (hash !== entry.sha256) {
    throw new Error(`${entry.name} is not the file that was signed`)
  }
}

function verifyRelease(options) {
  const manifest = readSignedManifest(options)
  for (const kind of REQUIRED_KINDS) {
    if (!manifest.files.some(entry => entry.kind === kind)) {
      throw new Error(`the manifest has no ${kind} entry`)
    }
  }
  const tarballName = basename(options.tarballPath)
  if (
    !manifest.files.some(
      entry => entry.kind === 'package' && entry.name === tarballName,
    )
  ) {
    throw new Error(`the manifest has no entry for ${tarballName}`)
  }
  for (const entry of manifest.files) {
    const path =
      entry.kind === 'package'
        ? options.tarballPath
        : join(dirname(options.manifestPath), basename(entry.name))
    checkFile(entry, path)
  }
  return manifest
}

try {
  const manifest = verifyRelease(readOptions())
  const { name, version } = manifest.package
  console.log(`OK: ${name}@${version}, commit ${manifest.git_commit}`)
} catch (error) {
  console.error(`FAILED: ${error.message}`)
  process.exit(1)
}
