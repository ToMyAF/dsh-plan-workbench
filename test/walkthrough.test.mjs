import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert'
import { apply } from '../index.js'

const root = mkdtempSync(join(tmpdir(), 'dsh-walkthrough-'))
execFileSync('git', ['init', '--quiet'], { cwd: root })
execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root })
execFileSync('git', ['config', 'user.name', 'test'], { cwd: root })

const summary = {
  turn: 1,
  cwd: root,
  snapshot: { before: 'snap-a', after: 'snap-b' },
  files: [{ path: 'a.txt', display: 'a.txt', added: 1, deleted: 1 }],
  total: 1,
  added: 1,
  deleted: 1,
}

const diff = {
  kind: 'text',
  path: 'a.txt',
  display: 'a.txt',
  before: 'x\ny\n',
  after: 'x\nz\n',
  coarse: false,
  hunks: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [' x', '-y', '+z'] }],
}

const service = {
  summary: (sessionId, seq) => (sessionId === 's1' && seq === 7 ? summary : undefined),
  diff: async () => diff,
}

const handlers = new Map()
const ctx = {
  on: (name, handler) => handlers.set(name, handler),
  get: (name) => (name === 'workspaceChanges' ? service : undefined),
}

apply(ctx, {})
assert.ok(handlers.has('session/event'), 'session/event listener registered')

const session = { id: 's1', cwd: root, events: [] }
const emit = (event) => handlers.get('session/event')(session, event)
emit({ seq: 1, type: 'turn/start', data: { turn: 1 } })
emit({ seq: 2, type: 'user/message', data: { content: [{ type: 'text', text: '把计划的第三步改一下' }], source: { kind: 'user' } } })
emit({ seq: 3, type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'reasoning', text: 'internal thinking' }, { type: 'text', text: '已把第三步改成两段。' }] } } })
emit({ seq: 4, type: 'tool/call', data: { turn: 1, name: 'edit' } })
emit({ seq: 5, type: 'tool/call', data: { turn: 1, name: 'edit' } })
emit({ seq: 7, type: 'workspace/changes', data: { turn: 1 } })
await new Promise((resolve) => setTimeout(resolve, 500))

const directory = join(root, '.dsh-walkthrough')
for (const name of ['index.json', 'index.md', join('turn-1', 'walkthrough.md'), join('turn-1', 'manifest.json'), join('turn-1', 'changes.patch')]) {
  assert.ok(existsSync(join(directory, name)), `wrote ${name}`)
}

const manifest = JSON.parse(readFileSync(join(directory, 'turn-1', 'manifest.json'), 'utf8'))
assert.equal(manifest.turn, 1)
assert.equal(manifest.sessionId, 's1')
assert.equal(manifest.files.length, 1)
assert.equal(manifest.files[0].kind, 'text')
assert.equal(manifest.prompt, '把计划的第三步改一下', 'records the turn request')
assert.equal(manifest.summary, '已把第三步改成两段。', 'records the turn conclusion without reasoning text')
assert.deepEqual(manifest.tools, ['edit'], 'records each tool once')

const patch = readFileSync(join(directory, 'turn-1', 'changes.patch'), 'utf8')
assert.ok(patch.includes('-y'), 'patch carries the removed line')
assert.ok(patch.includes('+z'), 'patch carries the added line')

const index = JSON.parse(readFileSync(join(directory, 'index.json'), 'utf8'))
assert.equal(index.total, 1)
assert.equal(index.entries[0].turn, 1)

const exclude = readFileSync(join(root, '.git', 'info', 'exclude'), 'utf8')
assert.ok(/^\/\.dsh-walkthrough\/$/m.test(exclude), 'git exclude carries the baseline directory')

const status = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' })
assert.equal(status.trim(), '', 'baseline directory is invisible to git')

// A second delivery of the same turn must not duplicate the baseline.
emit({ seq: 8, type: 'workspace/changes', data: { turn: 1 } })
await new Promise((resolve) => setTimeout(resolve, 300))
const again = JSON.parse(readFileSync(join(directory, 'index.json'), 'utf8'))
assert.equal(again.total, 1, 'same turn recorded once')

console.log('walkthrough host: assertions passed')
rmSync(root, { recursive: true, force: true })
