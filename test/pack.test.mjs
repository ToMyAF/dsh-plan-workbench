// Packing contract: the tarball a stranger installs must carry every runtime
// file, and the bundle patch must point at the same package name as manifest.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const root = path.resolve(here, '..')
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

// Minimal tar reader: enough to list entry names and sizes, no dependencies.
function tarEntries(buffer) {
  const entries = new Map()
  let offset = 0
  while (offset + 512 <= buffer.length) {
    const name = buffer.toString('utf8', offset, offset + 100).replace(/\0.*$/s, '')
    if (name === '') break
    const size = parseInt(buffer.toString('utf8', offset + 124, offset + 136).replace(/\0.*$/s, '').trim() || '0', 8)
    entries.set(name, size)
    offset += 512 + Math.ceil(size / 512) * 512
  }
  return entries
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-pack-'))
try {
  // A shell is required on Windows: npm is a .cmd shim and spawn cannot run it directly.
  execFileSync('npm pack --pack-destination "' + scratch + '" --silent', {
    cwd: root,
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const tarball = fs.readdirSync(scratch).find((entry) => entry.endsWith('.tgz'))
  assert.ok(tarball !== undefined, 'npm pack produced no tarball')
  const entries = tarEntries(zlib.gunzipSync(fs.readFileSync(path.join(scratch, tarball))))

  for (const required of [
    'package/package.json',
    'package/index.js',
    'package/client.js',
    'package/cordis.patch.yml',
    'package/README.md',
    'package/LICENSE',
    'package/icon.svg',
    'package/locale/en.json',
    'package/locale/zh.json',
    'package/assets/mermaid.min.js',
    'package/assets/mermaid.LICENSE.txt',
  ]) {
    assert.ok(entries.has(required), `tarball is missing ${required}`)
  }
  assert.ok(entries.get('package/assets/mermaid.min.js') > 1024 * 1024, 'mermaid bundle looks truncated')

  for (const exported of ['.', './client', './icon']) {
    const target = manifest.exports[exported]
    assert.equal(typeof target, 'string', `exports["${exported}"] should be a path`)
    assert.ok(entries.has(`package/${target.replace(/^\.\//, '')}`), `exports["${exported}"] -> ${target} is not packed`)
  }

  const patch = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8')
  const patched = /name:\s*'([^']+)'/.exec(patch)
  assert.ok(patched !== null, 'cordis.patch.yml has no row name')
  assert.equal(patched[1], manifest.name, 'bundle patch name and package name disagree')
  assert.equal(manifest.private, undefined, 'package.json must not be private to install from a tarball')
  console.log(`pack contract: ${entries.size} entries, name ${manifest.name} ok`)
} finally {
  fs.rmSync(scratch, { recursive: true, force: true })
}
