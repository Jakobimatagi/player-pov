#!/usr/bin/env node
// Download a detector model into public/models/ so Vite serves it at /models/<file> (issue #101).
//
// The source, size and SHA-256 of each model live in src/vision/models.json. The download is
// rejected unless its size matches and, once pinned, its SHA-256 matches too. The file is only
// data handed to ONNX Runtime; nothing downloaded is executed.
//
// Usage:
//   node scripts/fetch-model.mjs [file]          default yolox_s.onnx
//   node scripts/fetch-model.mjs [file] --pin    record the SHA-256 in models.json when it is
//                                                unset (review the source first, then commit it)

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const MANIFEST = join(ROOT, 'src', 'vision', 'models.json')

const args = process.argv.slice(2)
const pin = args.includes('--pin')
const file = args.find((a) => !a.startsWith('--')) ?? 'yolox_s.onnx'

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'))
const entry = manifest[file]
if (!entry) {
  console.error(`${file} is not in src/vision/models.json (${Object.keys(manifest).join(', ')})`)
  process.exit(1)
}

const dest = join(ROOT, 'public', 'models', file)
const sha = (buf) => createHash('sha256').update(buf).digest('hex')

if (existsSync(dest)) {
  const have = readFileSync(dest)
  if (have.length === entry.bytes && (!entry.sha256 || sha(have) === entry.sha256)) {
    console.log(`${file} is already in public/models.`)
    process.exit(0)
  }
}

console.log(`Downloading ${entry.url} (${(entry.bytes / 1e6).toFixed(1)} MB, ${entry.licence})`)
const res = await fetch(entry.url, { redirect: 'follow' })
if (!res.ok) {
  console.error(`HTTP ${res.status}`)
  process.exit(1)
}
const buf = Buffer.from(await res.arrayBuffer())
if (buf.length !== entry.bytes) {
  console.error(`Got ${buf.length} bytes, expected ${entry.bytes}. Not saved.`)
  process.exit(1)
}
const digest = sha(buf)
if (entry.sha256 && digest !== entry.sha256) {
  console.error(`SHA-256 ${digest} does not match the pinned ${entry.sha256}. Not saved.`)
  process.exit(1)
}
if (!entry.sha256) {
  if (!pin) {
    console.error(
      `SHA-256 is ${digest}; models.json has none pinned. Re-run with --pin to record it.`,
    )
    process.exit(1)
  }
  entry.sha256 = digest
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`Pinned SHA-256 ${digest} in src/vision/models.json.`)
}

mkdirSync(dirname(dest), { recursive: true })
writeFileSync(`${dest}.part`, buf)
renameSync(`${dest}.part`, dest)
console.log(`Saved public/models/${file}.`)
