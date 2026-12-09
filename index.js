/**
 * Host half of the Antigravity kit: writes a walkthrough baseline after every
 * completed turn that changed files.
 *
 * The baseline lives inside the project, but under a directory that is listed in
 * `<gitdir>/info/exclude` — the one git mechanism for local-only ignores, which
 * never shows up as a repository change. Files are written with `node:fs`, not
 * through file tools, so the writes never enter `workspace/changes`, never need
 * an approval, and never recurse into a second baseline.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative } from 'node:path'

/** Where the vendored mermaid bundle is served from, and where it sits on disk. */
const MERMAID_ROUTE = '/antigravity-kit/mermaid.js'
const MERMAID_FILE = new URL('./assets/mermaid.min.js', import.meta.url)
/** Set once the file has been read, so a repeat request is a header-only answer. */
let mermaidBundle

const DEFAULT_CONFIG = {
  directory: '.dsh-walkthrough',
  excludeFromGit: true,
  snapshots: false,
  maxFiles: 200,
  maxPatchBytes: 1048576,
  indexLimit: 100,
  includePrompts: true,
}

const DIFF_TIMEOUT_MS = 30000

/** Lines the runtime prepends to a user message; they are not something the user asked. */
const RUNTIME_NOTE = /^(Time sampled while preparing|Browser time zone for this request|Elapsed since the preceding step)/

export function apply(ctx, config = {}) {
  const options = { ...DEFAULT_CONFIG, ...(config !== null && typeof config === 'object' ? config : {}) }
  /** One chain per session keeps turn order without blocking the event feed. */
  const queues = new Map()
  /** Turns already written; the two entry points below can both see the same turn. */
  const recorded = new Set()
  /** Turn number last announced by `turn/start`, for events that carry no turn. */
  const current = new Map()
  /** What each turn said and ran, from the committed event feed. */
  const contexts = new Map()

  const contextFor = (sessionId, turn) => {
    const key = `${sessionId}:${turn}`
    let context = contexts.get(key)
    if (context === undefined) {
      context = { prompt: '', summary: '', tools: [] }
      contexts.set(key, context)
    }
    return context
  }

  const schedule = (session, seq, turn) => {
    if (session === undefined || typeof turn !== 'number') return
    const previous = queues.get(session.id) ?? Promise.resolve()
    queues.set(
      session.id,
      previous
        .then(() => recordTurn(ctx, options, session, seq, turn, recorded, contexts))
        .catch((error) => log(ctx, error)),
    )
  }

  ctx.on('session/event', (session, event) => {
    if (session === undefined || event === undefined) return
    const data = event.data !== undefined && event.data !== null ? event.data : {}
    if (event.type === 'turn/start') {
      current.set(session.id, data.turn)
      return
    }
    const turn = typeof data.turn === 'number' ? data.turn : current.get(session.id)
    if (typeof turn !== 'number') return
    if (event.type === 'workspace/changes') {
      schedule(session, event.seq, turn)
      return
    }
    if (event.type === 'turn/end') {
      if (!recorded.has(`${session.id}:${turn}`)) contexts.delete(`${session.id}:${turn}`)
      return
    }
    const context = contextFor(session.id, turn)
    if (event.type === 'user/message') {
      const text = messageText(data)
      if (text !== '') context.prompt = text
    } else if (event.type === 'assistant/message') {
      const text = messageText(data)
      if (text !== '') context.summary = text
    } else if (event.type === 'tool/call') {
      const name = data.name
      if (typeof name === 'string' && !context.tools.includes(name)) context.tools.push(name)
    }
  })

  registerMermaidRoute(ctx)
}

/**
 * Serve the vendored mermaid bundle so the workbench can draw diagrams. The
 * route is registered inside a reactive `ctx.inject` so a web server that comes
 * up after activation still gets the route; a CLI-only run never answers and the
 * workbench falls back to a code block. Requests pass the same connection trust
 * check the other browser routes use, so the bundle is not readable without a
 * trusted page connection.
 */
function registerMermaidRoute(ctx) {
  if (typeof ctx.inject !== 'function') {
    info(ctx, 'antigravity-kit: ctx.inject unavailable, mermaid route not registered')
    return
  }
  ctx.inject(['webServer'], (webCtx) => {
    const server = webCtx.webServer
    if (server === undefined || server === null || typeof server.register !== 'function') return
    try {
      const dispose = server.register({ kind: 'exact', path: MERMAID_ROUTE, handler: (req, res) => serveMermaid(webCtx, req, res) })
      if (typeof dispose === 'function') webCtx.effect(() => dispose)
      info(ctx, `antigravity-kit: mermaid route registered at ${MERMAID_ROUTE}`)
    } catch (error) {
      log(ctx, error)
    }
  })
}

async function serveMermaid(ctx, req, res) {
  const connection = typeof ctx.get === 'function' ? ctx.get('connection') : undefined
  if (connection !== undefined && connection !== null && typeof connection.requestRejection === 'function' && connection.requestRejection(req) !== undefined) {
    res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('unauthorized')
    return
  }
  const method = typeof req.method === 'string' ? req.method.toUpperCase() : 'GET'
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405)
    res.end()
    return
  }
  if (mermaidBundle === undefined) {
    try {
      const body = await readFile(MERMAID_FILE)
      mermaidBundle = { body, etag: `"${createHash('sha1').update(body).digest('hex')}"` }
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('not found')
      return
    }
  }
  const { body, etag } = mermaidBundle
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { 'cache-control': 'public, max-age=31536000, immutable', etag })
    res.end()
    return
  }
  res.writeHead(200, {
    'content-type': 'text/javascript; charset=utf-8',
    'content-length': String(body.byteLength),
    'cache-control': 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
    etag,
  })
  res.end(method === 'HEAD' ? undefined : body)
}

async function recordTurn(ctx, options, session, seq, turn, recorded, contexts) {
  const key = `${session.id}:${turn}`
  if (recorded.has(key)) return
  const changes = typeof ctx.get === 'function' ? ctx.get('workspaceChanges') : undefined
  if (changes === undefined || changes === null) return
  const summary = changes.summary(session.id, seq)
  if (summary === undefined || summary === null || !Array.isArray(summary.files) || summary.files.length === 0) return
  recorded.add(key)
  const cwd = summary.cwd
  if (typeof cwd !== 'string' || cwd === '') return

  const directory = isAbsolute(options.directory) ? options.directory : join(cwd, options.directory)
  const turnDirectory = join(directory, `turn-${turn}`)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DIFF_TIMEOUT_MS)
  const files = []
  try {
    for (const [index, file] of summary.files.slice(0, options.maxFiles).entries()) {
      let diff
      try {
        diff = await changes.diff(session.id, seq, index, controller.signal)
      } catch {
        diff = undefined
      }
      files.push({ file, diff })
    }
  } finally {
    clearTimeout(timer)
  }

  const context = contexts.get(`${session.id}:${turn}`) ?? { prompt: '', summary: '', tools: [] }
  const manifest = {
    schema: 1,
    turn,
    at: new Date().toISOString(),
    sessionId: String(session.id),
    cwd,
    snapshot: summary.snapshot,
    prompt: options.includePrompts ? clip(context.prompt, 4000) : undefined,
    summary: options.includePrompts ? clip(context.summary, 4000) : undefined,
    tools: context.tools,
    files: files.map(({ file, diff }) => ({
      path: file.path,
      display: file.display,
      added: file.added,
      deleted: file.deleted,
      kind: diff === undefined ? 'unavailable' : diff.kind,
    })),
  }

  await mkdir(turnDirectory, { recursive: true })
  await writeAtomic(join(turnDirectory, 'changes.patch'), patchDocument(files, options.maxPatchBytes))
  await writeAtomic(join(turnDirectory, 'manifest.json'), `${JSON.stringify(manifest, undefined, 2)}\n`)
  if (options.snapshots) await writeSnapshots(turnDirectory, files)
  await writeAtomic(join(turnDirectory, 'walkthrough.md'), walkthroughDocument(manifest, options))
  await rebuildIndex(directory, cwd, options)
  if (options.excludeFromGit) await ensureExcluded(cwd, options.directory)
  contexts.delete(key)
}

function patchDocument(files, maxBytes) {
  const parts = []
  let size = 0
  for (const { file, diff } of files) {
    const part = patchForFile(file, diff)
    if (size + part.length > maxBytes) {
      parts.push(`# truncated: remaining files omitted (${file.display})\n`)
      break
    }
    size += part.length
    parts.push(part)
  }
  return parts.join('\n')
}

function patchForFile(file, diff) {
  const title = `diff -- ${file.display}  +${file.added} -${file.deleted}\n`
  if (diff === undefined) return `${title}# diff unavailable (no baseline for this file)\n`
  if (diff.kind === 'binary') return `${title}Binary file\n`
  if (diff.kind === 'oversized') return `${title}# diff omitted: file too large to compare\n`
  const header = `--- ${diff.before ? `a/${diff.path}` : '/dev/null'}\n+++ ${diff.after ? `b/${diff.path}` : '/dev/null'}\n`
  const hunks = diff.hunks
    .map((hunk) => `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@\n${hunk.lines.join('\n')}`)
    .join('\n')
  return `${title}${header}${hunks}\n`
}

function walkthroughDocument(manifest, options) {
  const lines = [`# Walkthrough · turn ${manifest.turn}`, '']
  lines.push(`- 记录时间 / recorded: ${manifest.at}`)
  lines.push(`- 会话 / session: \`${manifest.sessionId}\``)
  lines.push(`- 文件 / files: ${manifest.files.length}  (+${sum(manifest.files, 'added')} / -${sum(manifest.files, 'deleted')})`)
  if (manifest.tools.length > 0) lines.push(`- 工具 / tools: ${manifest.tools.map((name) => `\`${name}\``).join(', ')}`)
  lines.push('')
  if (manifest.prompt !== undefined && manifest.prompt !== '') {
    lines.push('## 本轮要求 / Request', '', quote(manifest.prompt, 2000), '')
  }
  if (manifest.summary !== undefined && manifest.summary !== '') {
    lines.push('## 本轮结论 / Outcome', '', quote(manifest.summary, 2000), '')
  }
  lines.push('## 改动文件 / Changed files', '')
  for (const file of manifest.files) {
    lines.push(`- \`${file.path}\` (+${file.added} / -${file.deleted})`)
  }
  lines.push('')
  lines.push('## 补丁 / Patch', '')
  const patchPath = join(options.directory, `turn-${manifest.turn}`, 'changes.patch').replace(/\\/g, '/')
  lines.push(`完整补丁见 \`${patchPath}\`。/ Full diff in \`${patchPath}\`.`)
  lines.push('')
  return `${lines.join('\n')}\n`
}

async function writeSnapshots(turnDirectory, files) {
  const snapshots = join(turnDirectory, 'snapshots')
  for (const { file, diff } of files) {
    if (diff === undefined || diff.kind !== 'text' || !diff.after) continue
    const target = join(snapshots, file.path)
    await mkdir(dirname(target), { recursive: true })
    await writeAtomic(target, diff.hunks.map((hunk) => hunk.lines.join('\n')).join('\n'))
  }
}

async function rebuildIndex(directory, cwd, options) {
  let names
  try {
    names = await readdir(directory)
  } catch {
    return
  }
  const turns = names
    .map((name) => /^turn-(\d+)$/.exec(name))
    .filter((match) => match !== null)
    .map((match) => Number(match[1]))
    .sort((left, right) => right - left)
  const entries = []
  for (const turn of turns.slice(0, options.indexLimit)) {
    try {
      const text = await readFile(join(directory, `turn-${turn}`, 'manifest.json'), 'utf8')
      const manifest = JSON.parse(text)
      entries.push({
        turn: manifest.turn,
        at: manifest.at,
        files: Array.isArray(manifest.files) ? manifest.files.length : 0,
        added: sum(manifest.files, 'added'),
        deleted: sum(manifest.files, 'deleted'),
        prompt: typeof manifest.prompt === 'string' ? clip(manifest.prompt, 240) : '',
        walkthrough: toPosix(relative(cwd, join(directory, `turn-${turn}`, 'walkthrough.md'))),
        patch: toPosix(relative(cwd, join(directory, `turn-${turn}`, 'changes.patch'))),
      })
    } catch {
      continue
    }
  }
  const index = { schema: 1, updatedAt: new Date().toISOString(), total: turns.length, entries }
  await writeAtomic(join(directory, 'index.json'), `${JSON.stringify(index, undefined, 2)}\n`)
  const lines = ['# 修改基线 / Modification baselines', '', `共 ${turns.length} 轮。/ ${turns.length} turn(s).`, '']
  for (const entry of entries) {
    lines.push(`- **turn ${entry.turn}** · ${entry.at} · ${entry.files} 个文件 (+${entry.added} / -${entry.deleted})`)
    if (entry.prompt !== '') lines.push(`  - ${entry.prompt.replace(/\n/g, ' ')}`)
    lines.push(`  - [walkthrough](${encodeURI(entry.walkthrough)}) · [patch](${encodeURI(entry.patch)})`)
  }
  lines.push('')
  await writeAtomic(join(directory, 'index.md'), lines.join('\n'))
}

/** Register the baseline directory in git's local exclude file, never `.gitignore`. */
async function ensureExcluded(cwd, directory) {
  const exclude = await excludeFile(cwd)
  if (exclude === undefined) return
  const pattern = `/${toPosix(directory).replace(/^\/+|\/+$/g, '')}/`
  let current = ''
  try {
    current = await readFile(exclude, 'utf8')
  } catch {
    current = ''
  }
  if (current.split(/\r?\n/).includes(pattern)) return
  await mkdir(dirname(exclude), { recursive: true })
  const suffix = current === '' || current.endsWith('\n') ? '' : '\n'
  await writeFile(exclude, `${current}${suffix}\n# DSH antigravity kit baseline\n${pattern}\n`, 'utf8')
}

async function excludeFile(cwd) {
  const dotGit = join(cwd, '.git')
  let info
  try {
    info = await stat(dotGit)
  } catch {
    return undefined
  }
  if (info.isDirectory()) return join(dotGit, 'info', 'exclude')
  try {
    const text = await readFile(dotGit, 'utf8')
    const match = /^gitdir:\s*(.+)$/m.exec(text)
    if (match === null) return undefined
    const gitDirectory = isAbsolute(match[1].trim()) ? match[1].trim() : join(cwd, match[1].trim())
    return join(gitDirectory, 'info', 'exclude')
  } catch {
    return undefined
  }
}

/** The human-facing text of a message event: text blocks only, never reasoning or tool calls. */
function messageText(data) {
  if (data === null || data === undefined) return ''
  const message = data.message !== undefined && data.message !== null ? data.message : data
  const content = Array.isArray(message.content) ? message.content : undefined
  if (content === undefined) return withoutRuntimeNotes(flattenText(data).trim())
  const parts = []
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return withoutRuntimeNotes(parts.join('\n\n').trim())
}

/** Drop the runtime's own timestamp/time-zone preamble from a user message. */
function withoutRuntimeNotes(text) {
  const lines = text.split('\n')
  let index = 0
  while (index < lines.length && RUNTIME_NOTE.test(lines[index])) index += 1
  const rest = lines.slice(index).join('\n').trim()
  return rest === '' ? text : rest
}

/** Collect the human-facing text of an event payload without assuming one schema. */
function flattenText(value) {
  const parts = []
  const visit = (node, depth) => {
    if (node === null || node === undefined || depth > 6) return
    if (typeof node === 'string') {
      parts.push(node)
      return
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1)
      return
    }
    if (typeof node !== 'object') return
    if (typeof node.text === 'string') parts.push(node.text)
    else if (typeof node.content === 'string') parts.push(node.content)
    else for (const key of ['content', 'message', 'parts', 'blocks', 'data']) visit(node[key], depth + 1)
  }
  visit(value, 0)
  return parts.join('\n').trim()
}

async function writeAtomic(target, text) {
  const temporary = `${target}.tmp-${process.pid}`
  await writeFile(temporary, text, 'utf8')
  await rename(temporary, target)
}

function sum(files, key) {
  if (!Array.isArray(files)) return 0
  return files.reduce((total, file) => total + (typeof file[key] === 'number' ? file[key] : 0), 0)
}

function quote(text, limit) {
  return text
    .slice(0, limit)
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n')
}

function clip(text, limit) {
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

function toPosix(path) {
  return path.replace(/\\/g, '/')
}

function log(ctx, error) {
  try {
    if (typeof ctx.logger === 'function') ctx.logger().warn?.('antigravity-kit: walkthrough failed', error)
  } catch {
    // A broken logger must never break the session event feed.
  }
}

function info(ctx, message) {
  try {
    if (typeof ctx.logger === 'function') ctx.logger().info?.(message)
  } catch {
    // A broken logger must never break activation.
  }
}
