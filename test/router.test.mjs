import assert from 'node:assert'
import { apply } from '../index.js'

const registered = []
const injected = []
const infos = []

const connection = { requestRejection: () => undefined }

function makeWebCtx(conn) {
  return {
    webServer: {
      register: (definition) => {
        registered.push(definition)
        return () => {}
      },
    },
    effect: (fn) => fn(),
    get: (name) => (name === 'connection' ? conn : undefined),
  }
}

const ctx = {
  on: () => {},
  logger: () => ({
    info: (message) => infos.push(message),
    warn: (message) => infos.push(message),
  }),
  get: (name) => (name === 'connection' ? connection : undefined),
  inject: (names, run) => {
    injected.push(names)
    run(makeWebCtx(connection))
  },
}

apply(ctx, {})

assert.deepEqual(injected[0], ['webServer'], 'reactively injects the web server')
assert.equal(registered.length, 1, 'registers exactly one route')
assert.equal(registered[0].kind, 'exact')
assert.equal(registered[0].path, '/antigravity-kit/mermaid.js')
assert.equal(typeof registered[0].handler, 'function')
assert.ok(infos.some((message) => String(message).includes('mermaid route registered')), 'announces the route')

function makeResponse() {
  return {
    status: 0,
    headers: {},
    body: undefined,
    writeHead(status, headers) {
      this.status = status
      this.headers = headers ?? {}
    },
    end(body) {
      this.body = body
    },
  }
}

const handler = registered[0].handler

/** Activates the plugin again against a chosen connection trust answer. */
function handlerWith(conn) {
  const captured = []
  apply(
    {
      on: () => {},
      logger: () => ({ info: () => {}, warn: () => {} }),
      get: () => conn,
      inject: (names, run) =>
        run({
          webServer: { register: (definition) => captured.push(definition) },
          effect: (fn) => fn(),
          get: () => conn,
        }),
    },
    {},
  )
  return captured[0].handler
}

const getResponse = makeResponse()
await handler({ method: 'GET', headers: {} }, getResponse)
assert.equal(getResponse.status, 200, 'GET serves the bundle')
assert.ok(getResponse.headers['content-type'].includes('javascript'))
assert.match(getResponse.headers.etag, /^"[0-9a-f]{40}"$/)
assert.ok(getResponse.body.byteLength > 1000000, 'serves the vendored mermaid bundle')

const revalidated = makeResponse()
await handler({ method: 'GET', headers: { 'if-none-match': getResponse.headers.etag } }, revalidated)
assert.equal(revalidated.status, 304, 'revalidates by ETag')
assert.equal(revalidated.body, undefined)

const headResponse = makeResponse()
await handler({ method: 'HEAD', headers: {} }, headResponse)
assert.equal(headResponse.status, 200, 'HEAD is allowed')
assert.equal(headResponse.body, undefined, 'HEAD carries no body')

const postResponse = makeResponse()
await handler({ method: 'POST', headers: {} }, postResponse)
assert.equal(postResponse.status, 405, 'writes are refused')

const untrusted = makeResponse()
await handlerWith({ requestRejection: () => ({ reason: 'untrusted' }) })({ method: 'GET', headers: {} }, untrusted)
assert.equal(untrusted.status, 401, 'an untrusted connection is refused')

console.log('router: assertions passed')
