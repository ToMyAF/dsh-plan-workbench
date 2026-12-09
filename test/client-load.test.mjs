import { readFileSync } from 'node:fs'
import assert from 'node:assert'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

let loaded
globalThis.window = {
  __ModuleLoader__: {
    load: (options) => {
      loaded = options
    },
  },
}
globalThis.document = {
  createElement: () => ({ id: '', textContent: '', remove: () => {} }),
  head: { appendChild: () => {} },
}

new Function('window', source)(globalThis.window)

assert.ok(loaded, 'module registers itself with the client loader')
assert.equal(loaded.id, 'dsh-plan-workbench')

const logs = { info: [], error: [], warn: [] }
const originalInfo = console.info
const originalError = console.error
const originalWarn = console.warn
console.info = (...args) => logs.info.push(args)
console.error = (...args) => logs.error.push(args)
console.warn = (...args) => logs.warn.push(args)

function makeContext(overrides = {}) {
  const hooks = []
  const registrations = { slots: [], tabs: [] }
  const opened = []
  const tabs = []
  const focused = []
  const dictionaries = []
  const ctx = {
    effectCalls: 0,
    effect(fn) {
      ctx.effectCalls += 1
      hooks.push(fn())
    },
    locale: {
      register: (...args) => dictionaries.push(args),
      bind: () => (key) => `T:${key}`,
    },
    slots: {
      inject: (seat, run) => {
        run()
        return () => {}
      },
      register: (definition, component) => {
        registrations.slots.push({ seat: definition.name, definition, component })
      },
    },
    sidebarRightTabs: {
      register: (definition) => registrations.tabs.push(definition),
    },
    sidebarRight: {
      openResource: (address, options) => opened.push({ address, options }),
      tabsIn: () => tabs,
      focus: (id) => focused.push(id),
    },
    sessions: {},
    remote: { workspaceFiles: { read: async () => ({ ok: true, value: '' }) } },
    ...overrides,
  }
  return { ctx, hooks, registrations, opened, tabs, focused, dictionaries }
}

const factory = loaded.factory((name) => {
  assert.equal(name, 'react')
  return {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useMemo: (fn) => fn(),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useRef: () => ({ current: undefined }),
  }
})

assert.deepEqual(factory.inject, ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs', 'sessions', 'remote', 'remote.commands', 'remote.session'])

const { ctx, hooks, registrations, opened, tabs, focused, dictionaries } = makeContext()
factory.apply(ctx)

assert.ok(
  logs.info.some((args) => String(args[0]).startsWith('[antigravity-kit] client ready')),
  'announces the registered seats',
)
assert.equal(ctx.effectCalls, 3, 'ctx.effect owns the style element and the two dictionaries, never a seat')
assert.equal(dictionaries.length, 2, 'registers both languages')
assert.deepEqual(dictionaries.map((args) => args[1]).sort(), ['en', 'zh'])
for (const [namespace, language, dict] of dictionaries) {
  assert.equal(namespace, 'antigravity-kit', `${language} registers into the plugin namespace`)
  assert.ok(Object.keys(dict).length >= 45, `${language} dictionary keeps the full key set`)
}

// Every key the module asks for must exist, in both languages.
const english = globalThis.__dshAkInternals.dictionaries.en
const chinese = globalThis.__dshAkInternals.dictionaries.zh
assert.deepEqual(Object.keys(chinese).sort(), Object.keys(english).sort(), 'both languages carry the same keys')
const usedKeys = new Set()
for (const match of source.matchAll(/\bt\('([a-zA-Z.]+)'\)/g)) usedKeys.add(match[1])
for (const match of source.matchAll(/safeText\(t, '([a-zA-Z.]+)'\)/g)) usedKeys.add(match[1])
for (const key of usedKeys) {
  assert.ok(key in english, `en defines ${key}`)
  assert.ok(key in chinese, `zh defines ${key}`)
}

const seats = registrations.slots.map((entry) => entry.seat)
for (const seat of [
  'conversation.plan-review.actions',
  'conversation.session.header.actions',
  'conversation.chat.turnTail',
  'sidebar.right.pane.tab',
  'sidebar.right.pane.tab.title',
  'conversation.composer',
]) {
  assert.ok(seats.includes(seat), `registers ${seat}`)
}
assert.equal(seats.filter((seat) => seat === 'sidebar.right.pane.tab').length, 2)
assert.deepEqual(registrations.tabs.map((tab) => tab.kind).sort(), ['plan-studio', 'walkthrough'])
for (const tab of registrations.tabs) {
  assert.ok(tab.patterns.length > 0, 'tab type declares patterns')
  assert.equal(typeof tab.canOpen, 'function')
  assert.ok(!tab.canOpen('dsh-resource://file/session/s1/a.txt'), 'does not claim file addresses')
}
const studioTab = registrations.tabs.find((tab) => tab.kind === 'plan-studio')
assert.ok(studioTab.canOpen('dsh-resource://plan-studio/s1/history'), 'claims the history address')
assert.ok(studioTab.canOpen('dsh-resource://plan-studio/s1/history/k1'), 'claims a picked plan address')
assert.ok(studioTab.canOpen('dsh-resource://plan-studio/s1/k1'), 'still claims a pending review address')
assert.ok(!studioTab.canOpen('dsh-resource://plan-studio/s1'), 'leaves the bare session address unclaimed')

const seat = registrations.slots.find((entry) => entry.seat === 'conversation.plan-review.actions')
const review = { id: 'r1', plan: '# Plan\n\nbody\n', approve: { label: 'Go' }, decline: { label: 'No' } }
seat.definition.inject('s1').openStudio(review, 'k1')
assert.equal(opened.length, 1, 'workbench mode opens one tab')
assert.equal(opened[0].address, 'dsh-resource://plan-studio/s1/k1', 'leaves the shipped preview address alone')
assert.equal(opened[0].options.params.planStudio.title, 'Plan')
assert.equal(opened[0].options.params.planStudio.requestKey, 'k1')
assert.equal(opened[0].options.params.planStudio.declineLabel, 'No')

const ak = globalThis.__dshAkInternals

// Auto-open: only a review that is still pending opens, once per request.
assert.equal(ak.shouldAutoOpenReview('workbench', 'r1', 'k1', false), false, 'an answered review never auto-opens')
assert.equal(ak.shouldAutoOpenReview('workbench', 'r1', 'k1', true), true, 'a pending review auto-opens')
assert.equal(ak.shouldAutoOpenReview('workbench', 'r1', 'k1', true), false, 'the same request is not opened twice')
assert.equal(ak.shouldAutoOpenReview('workbench', 'r1', 'k2', true), true, 'a different request auto-opens again')
assert.equal(ak.shouldAutoOpenReview('builtin', 'r9', 'k9', true), false, 'builtin mode leaves the native preview alone')

// The shipped preview tab is retired only when it is a plan-review address.
const closed = []
const right = {
  tabsIn: () => [
    { id: 'file-1', contentId: 'dsh-resource://file/session/s1/a.txt' },
    { id: 'preview-1', contentId: 'dsh-resource://plan-review/s1/seat:k1' },
  ],
  close: (id) => closed.push(id),
}
assert.equal(ak.retireShippedPreview(right, 's1'), true, 'closes the shipped preview tab')

// A preview record that names itself only by kind is still recognised.
const byKind = []
assert.equal(ak.retireShippedPreview({
  tabsIn: (sessionId) => [{ id: 'k-1', kind: 'plan', contentId: 'dsh-resource://something/s1/x' }],
  closeIn: (sessionId, id) => byKind.push(`${sessionId}/${id}`),
}, 's1'), true, 'finds the preview by kind')
assert.deepEqual(byKind, ['s1/k-1'], 'closes within the named session')
assert.deepEqual(closed, ['preview-1'], 'never closes an unrelated tab')

// Layout records do not always name the resource in contentId.
for (const [field, tab] of [
  ['address', { id: 'a1', address: 'dsh-resource://plan-review/s1/seat:k2' }],
  ['navigation.address', { id: 'a2', navigation: { address: 'dsh-resource://plan-review/s1/seat:k3' } }],
  ['nested tab.address', { id: 'a3', tab: { address: 'dsh-resource://plan-review/s1/seat:k4' } }],
]) {
  const seen = []
  const fake = { tabsIn: () => [tab], close: (id) => seen.push(id) }
  assert.equal(ak.retireShippedPreview(fake, 's1'), true, `finds the preview through ${field}`)
  assert.deepEqual(seen, [tab.id], `closes the tab found through ${field}`)
}

// Never touches our own workbench tab or a file tab.
const untouched = []
assert.equal(ak.retireShippedPreview({
  tabsIn: () => [
    { id: 'studio', contentId: 'dsh-resource://plan-studio/s1/k1' },
    { id: 'file', address: 'dsh-resource://file/session/s1/a.txt' },
  ],
  close: (id) => untouched.push(id),
}, 's1'), false, 'leaves non-preview tabs alone')
assert.deepEqual(untouched, [], 'closes nothing when no preview tab exists')

const described = ak.describeSidebarTabs({ tabsIn: () => [{ id: 'x', kind: 'plan', contentId: 'dsh-resource://plan-review/s1/seat:k1' }] }, 's1')
assert.deepEqual(described, [{ id: 'x', kind: 'plan', addresses: ['dsh-resource://plan-review/s1/seat:k1'] }], 'diagnostic names the fields')
assert.equal(ak.retireShippedPreview({ tabsIn: () => [{ id: 'x', contentId: 'dsh-resource://plan-review/s2/seat:k1' }], close: () => closed.push('x') }, 's1'), false, 'ignores another session')
assert.equal(ak.retireShippedPreview(undefined, 's1'), false, 'survives a missing sidebar')
assert.equal(ak.retireShippedPreview({}, 's1'), false, 'survives a sidebar without tabsIn')

// The comment column is collapsed until the user pins it, and the pin is sticky.
assert.equal(ak.commentsAsideClass(false), 'dsh-ak-comments dsh-ak-comments--collapsed', 'collapsed by default')
assert.equal(ak.commentsAsideClass(true), 'dsh-ak-comments', 'pinned shows the list')
assert.equal(ak.pinnedOf('1'), true, 'a stored 1 means pinned')
assert.equal(ak.pinnedOf('0'), false, 'a stored 0 means collapsed')
assert.equal(ak.pinnedOf(undefined), false, 'nothing stored means collapsed')
assert.equal(ak.pinnedOf('yes'), false, 'garbage means collapsed')
assert.ok(source.includes("data-dsh-ak': 'unpin'"), 'the open list offers an unpin control')
assert.ok(source.includes("data-dsh-ak': 'comments-rail'"), 'the collapsed rail is clickable')

// The comment box must survive its own scroll (pasting text scrolls it).
const float = { parentNode: null }
const inner = { parentNode: null }
const middle = { parentNode: float }
inner.parentNode = middle
const outside = { parentNode: null }
assert.equal(ak.insideNode(float, float), true, 'a node is inside itself')
assert.equal(ak.insideNode(float, inner), true, 'walks two levels up')
assert.equal(ak.insideNode(float, outside), false, 'an unrelated node is outside')
assert.equal(ak.insideNode(float, null), false, 'null is never inside')
assert.equal(ak.insideNode(undefined, inner), false, 'a missing ancestor is never a match')

assert.equal(ak.planReviewKeyOf('dsh-resource://plan-review/s1/12:k9'), 'k9')
assert.equal(ak.planReviewKeyOf('dsh-resource://plan-review/s1/seat:k%201'), 'k 1', 'decodes the key')
assert.equal(ak.planReviewKeyOf('dsh-resource://plan-studio/s1/history'), undefined, 'ignores other kinds')
assert.equal(ak.planReviewSessionOf('dsh-resource://plan-review/s1/12:k9'), 's1')
assert.equal(ak.headingOf('intro\n# Hello world\nbody'), 'Hello world')

const walkthrough = registrations.slots.find((entry) => entry.seat === 'conversation.session.header.actions')
walkthrough.definition.inject('s1').openWalkthrough()
assert.equal(opened[1].address, 'dsh-resource://walkthrough/s1/index')

const history = registrations.slots
  .filter((entry) => entry.seat === 'conversation.session.header.actions')
  .find((entry) => String(entry.definition.id).endsWith('/history'))
assert.ok(history !== undefined, 'registers a history button next to the walkthrough button')
history.definition.inject('s1').openHistory()
assert.equal(opened[2].address, 'dsh-resource://plan-studio/s1/history')
assert.equal(opened[2].options.params.planStudio.mode, 'history', 'opens the workbench in history mode')
assert.equal(opened[2].options.params.planStudio.sessionId, 's1')

const turnLink = registrations.slots.find((entry) => entry.seat === 'conversation.chat.turnTail')
assert.ok(turnLink !== undefined, 'registers the per-turn plan link where the user can see it')
const turnInjected = turnLink.definition.inject('s1')
assert.equal(turnInjected.sessionId, 's1')
assert.equal(typeof turnInjected.loadPlans, 'function', 'the link reads the plan list itself')
assert.equal(typeof turnInjected.openPlan, 'function', 'the link opens a picked plan')
turnInjected.openPlan('c3')
assert.equal(opened[3].address, 'dsh-resource://plan-studio/s1/history/c3')
assert.equal(opened[3].options.params.planStudio.callId, 'c3')
assert.equal(opened[3].options.params.planStudio.mode, 'history')
assert.equal(turnLink.component({ turn: 3, sessionId: 's1', openPlan: () => {} }), null, 'a turn without a plan shows no link')

const observer = registrations.slots.find((entry) => entry.seat === 'conversation.composer')
assert.equal(observer.definition.select({ pendingInteraction: { key: 'k1', kind: 'plan-review', answer: () => {} } }), null, 'observer claims nothing')

// The translate function must be the one `bind` returns, so labels are text and
// tab titles never throw inside sidebarRightTabs.claim.
let picked = 0
const icon = seat.component({
  review: { id: 'r1', plan: '# Plan\n' },
  requestKey: 'k1',
  openStudio: () => {
    picked += 1
  },
})
assert.equal(icon.type, 'button', 'the top-right seat renders a button')
assert.equal(icon.props.className, 'dsh-ak-seatbutton', 'the button keeps icon and text together')
assert.equal(icon.props['data-dsh-ak'], 'open-studio', 'the button keeps its data attribute')
assert.equal(icon.props['aria-label'], 'T:studio.open', 'the button is labelled by the dictionary, not a raw key')
assert.equal(icon.props.title, 'T:studio.open', 'the hover tooltip carries the same text')
assert.equal(icon.children[0].type, 'svg', 'the button draws an icon instead of text')
assert.equal(icon.children[1].children[0], 'T:studio.open', 'the label rides next to the icon')
icon.props.onClick()
assert.equal(picked, 1, 'clicking the icon opens the workbench')
for (const tab of registrations.tabs) {
  assert.equal(typeof tab.title, 'function')
  assert.match(tab.title(), /^T:/, `tab ${tab.kind} title resolves through the dictionary`)
}

for (const dispose of hooks) if (typeof dispose === 'function') dispose()

// A failing seat must be reported and must not take the other seats down.
const failingRegistrations = []
const failing = makeContext({
  slots: {
    inject: (seat, run) => {
      if (seat === 'conversation.plan-review.actions') throw new Error('seat is not declared')
      run()
      return () => {}
    },
    register: (definition) => {
      failingRegistrations.push(definition.name)
    },
  },
})
logs.error.length = 0
factory.apply(failing.ctx)
assert.ok(
  logs.error.some((args) => String(args[0]).includes('[antigravity-kit] seat conversation.plan-review.actions failed')),
  'logs the failing seat loudly',
)
for (const seat of ['conversation.session.header.actions', 'sidebar.right.pane.tab', 'conversation.composer']) {
  assert.ok(failingRegistrations.includes(seat), `still registers ${seat} after a seat failure`)
}

// A runtime without locale.register must still render every seat.
const noLocale = makeContext({ locale: { bind: () => (key) => key } })
logs.warn.length = 0
factory.apply(noLocale.ctx)
assert.ok(
  logs.warn.some((args) => String(args[0]).includes('locale.register is unavailable')),
  'warns once instead of failing the plugin',
)
assert.ok(noLocale.registrations.slots.length >= 5, 'seats still register without a locale runtime')

// The declared config wins over the default for the auto-open path: builtin mode
// hands the shipped preview its own address. The card's button, however, always
// lands on the workbench — a preference must not swallow an explicit click.
const builtin = makeContext()
factory.apply(builtin.ctx, { planReviewOpen: 'builtin' })
assert.equal(builtin.registrations.slots.filter((entry) => entry.seat === 'sidebar.right.pane.tab').length, 2, 'the two own panes still register')
const builtinReview = { id: 'r1', plan: '# Plan\n', approve: { label: 'Go' }, decline: { label: 'No' } }
const builtinSeat = builtin.registrations.slots.find((entry) => entry.seat === 'conversation.plan-review.actions')
builtinSeat.definition.inject('s1').openStudio(builtinReview, 'k1')
assert.equal(builtin.opened[0].address, 'dsh-resource://plan-studio/s1/k1', 'the button opens the workbench even in builtin mode')

globalThis.__dshAkInternals.openReviewFor('s1', builtinReview, 'k1')
assert.equal(builtin.opened[1].address, 'dsh-resource://plan-review/s1/seat:k1', 'auto-open still delegates to the shipped preview address')
assert.equal(builtin.opened[1].options.params.planReview.title, 'Plan')
assert.equal(builtin.opened[1].options.params.planReview.markdown, '# Plan\n')

globalThis.__dshAkInternals.openWorkbenchFor('s1', builtinReview, 'k1')
assert.equal(builtin.opened[2].address, 'dsh-resource://plan-studio/s1/k1', 'the workbench opener ignores the preference')

console.info = originalInfo
console.error = originalError
console.warn = originalWarn
console.log('client load: assertions passed')
