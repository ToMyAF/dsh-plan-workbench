import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
let loaded
new Function('window', source)({ __ModuleLoader__: { load: (options) => { loaded = options } } })
assert.equal(loaded.id, '@local/dsh-antigravity-kit')
const ak = globalThis.__dshAkInternals
let count = 0
const check = (condition, message) => {
  assert.ok(condition, message)
  count += 1
}

// -- A submitted plan is an exit_plan_mode call carrying an H1 title ----------

const planCall = (callId, title, turn, argumentsText) => ({
  seq: 1,
  type: 'tool/call',
  data: { turn, step: 1, callId, name: 'exit_plan_mode', arguments: JSON.stringify({ plan: `# ${title}\n\nbody` }) },
})

const plan = ak.submittedPlanOf(planCall('c1', '收尾计划', 4))
check(plan.callId === 'c1', 'keeps the call id')
check(plan.turn === 4, 'keeps the turn')
check(plan.title === '收尾计划', 'takes the H1 as the title')
check(plan.markdown.startsWith('# 收尾计划'), 'keeps the markdown')

check(ak.submittedPlanOf(planCall('c1', 'x', 1)) !== undefined, 'rejects nothing when the plan has a title')
check(ak.submittedPlanOf({ type: 'tool/call', data: { name: 'exit_plan_mode', callId: 'c9', arguments: '{"plan":"no heading"}' } }) === undefined, 'requires an H1 title')
check(ak.submittedPlanOf({ type: 'tool/call', data: { name: 'exit_plan_mode', callId: 'c9', arguments: '{oops' } }) === undefined, 'survives malformed arguments')
check(ak.submittedPlanOf({ type: 'assistant/message', data: { message: { content: [] } } }) === undefined, 'ignores non-tool events')
check(ak.submittedPlanOf({ type: 'tool/call', data: { name: 'edit', arguments: '{}' } }) === undefined, 'ignores other tools')

const dispatch = ak.submittedPlanOf({
  type: 'tool/ptc-dispatch',
  data: { name: 'exit_plan_mode', subCallId: 'sub-1', arguments: { plan: '# 子计划\n\nbody' } },
})
check(dispatch.callId === 'sub-1', 'reads the sub call id for a ptc dispatch')
check(dispatch.title === '子计划', 'accepts pre-parsed arguments')

// -- Paging newest-first, bounded, de-duplicated ------------------------------

const pageOf = (records, hasMore) => async (request) => ({
  ok: true,
  value: { records, hasMore, cursor: request.throughSeq === undefined ? undefined : request.throughSeq - records.length },
})

const older = [
  { event: planCall('c0', '旧计划', 1) },
  { event: { type: 'user/message', data: { content: [] } } },
]
const newer = [
  { event: planCall('c3', '第三条', 6) },
  { event: planCall('c3', '第三条', 6) },
  { event: planCall('c2', '第二条', 3) },
]
const remote = {
  events: pageOf(newer, true),
  page: pageOf(older, false),
}
const collected = await ak.collectPlans(remote, 'session-1')
check(collected.error === undefined, 'reads without an error')
check(collected.plans.length === 3, `collects three plans, got ${collected.plans.length}`)
check(collected.plans.map((entry) => entry.callId).join(',') === 'c3,c2,c0', 'keeps newest-first order and drops duplicates')
check(collected.truncated === false, 'stops at the first page reporting no further history')

const failing = await ak.collectPlans({ events: async () => ({ ok: false, error: new Error('feed down') }) }, 'session-2')
check(failing.plans.length === 0, 'returns an empty list when the feed fails')
check(failing.error instanceof Error, 'reports the feed failure')

const endless = { events: pageOf(newer, true), page: pageOf(newer, true) }
const capped = await ak.collectPlans(endless, 'session-3')
check(capped.truncated === true, 'marks a capped scan as truncated')
check(capped.plans.length <= 40, 'never exceeds the page budget')

const paged = { events: async () => ({ ok: true, value: { records: newer, hasMore: true } }), page: async () => ({ ok: true, value: { records: [], hasMore: false } }) }
const emptyPage = await ak.collectPlans(paged, 'session-4')
check(emptyPage.plans.length === 2, 'stops when a page comes back empty')

// -- The new turn says which plan it annotates -------------------------------

const labels = {
  historyIntro: 'Inline comments on the plan from turn {turn} ({title}); continue from them and do not re-submit the whole plan.',
  title: 'Plan',
}
const feedback = '## Comments\n\n1. line 3'
const text = ak.historyPromptText(labels, { turn: 4, title: '收尾计划' }, feedback)
check(text.includes('turn 4'), 'fills the turn into the intro')
check(text.includes('收尾计划'), 'fills the title into the intro')
check(text.endsWith(feedback), 'appends the comment body verbatim')

const payload = ak.historyPromptPayload(labels, 'session-1', { turn: 4, title: '收尾计划' }, feedback)
check(payload.sessionId === 'session-1', 'targets the session')
check(payload.mode === 'queue', 'queues after the current turn')
check(payload.content.length === 1, 'sends exactly one part')
check(payload.content[0].type === 'text', 'sends text')
check(payload.content[0].text === text, 'sends the annotated body')
check(typeof payload.requestId === 'string' && payload.requestId !== '', 'carries a request id')
check(payload.requestId !== ak.historyPromptPayload(labels, 'session-1', { turn: 4, title: '收尾计划' }, feedback).requestId, 'request ids are unique')

const untitled = ak.historyPromptText(labels, { turn: undefined, title: undefined }, feedback)
check(untitled.includes('({title})') === false, 'falls back to the default plan label')
check(untitled.includes('(Plan)'), 'uses the default plan label when the title is missing')

// -- A new round is a plan round, not an execution ----------------------------

const line = ak.historyPromptLine(labels, { turn: 4, title: '收尾计划' }, feedback)
check(line.startsWith('/plan '), 'the round starts with the plan command')
check(line.includes('turn 4'), 'the command carries the annotated plan identity')
check(line.endsWith(feedback), 'the command carries the comments verbatim')
check(line.indexOf('\n') > 0, 'the command line keeps the multi-line body')

// -- Newest plan first --------------------------------------------------------

const ordered = ak.plansNewestFirst([
  { turn: 1, callId: 'a' },
  { turn: 7, callId: 'b' },
  { turn: 4, callId: 'c' },
])
check(ordered.map((entry) => entry.turn).join(',') === '7,4,1', 'sorts by turn descending')
check(ordered.length === 3, 'keeps every plan')
check(ak.plansNewestFirst([{ turn: 2, callId: 'x' }, { turn: 2, callId: 'y' }]).length === 2, 'keeps plans from the same turn')
check(ak.plansNewestFirst(undefined).length === 0, 'tolerates a missing list')
check(
  ak.plansNewestFirst([{ callId: 'a' }, { turn: 3, callId: 'b' }])[0].turn === 3,
  'plans without a turn sort last',
)

// -- Address grammar ---------------------------------------------------------

const historyAddress = 'dsh-resource://plan-studio/session-1/history'
const pickedAddress = 'dsh-resource://plan-studio/session-1/history/k1'
check(new RegExp('^dsh-resource://plan-studio/[^/?#]+(?:/[^/?#]+){1,2}$').test(historyAddress), 'the history address claims the studio tab')
check(new RegExp('^dsh-resource://plan-studio/[^/?#]+(?:/[^/?#]+){1,2}$').test(pickedAddress), 'a picked plan address also claims it')
check(new RegExp('^dsh-resource://plan-studio/[^/?#]+(?:/[^/?#]+){1,2}$').test('dsh-resource://plan-studio/session-1') === false, 'the bare session address stays unclaimed')

// -- The per-turn link only lights up on a plan turn -------------------------

const turnPlans = [{ turn: 1, callId: 'a' }, { turn: 4, callId: 'b' }]
check(ak.planOfTurn(turnPlans, 4).callId === 'b', 'finds the plan a turn produced')
check(ak.planOfTurn(turnPlans, 2) === undefined, 'no plan means no link')
check(ak.planOfTurn(undefined, 4) === undefined, 'tolerates a missing list')
check(ak.planOfTurn(turnPlans, undefined) === undefined, 'needs a turn number')

console.log(`plan history: ${count} assertions passed`)
