import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
let loaded
new Function('window', source)({ __ModuleLoader__: { load: (options) => { loaded = options } } })
assert.equal(loaded.id, '@local/dsh-antigravity-kit')
const ak = globalThis.__dshAkInternals

// -- Lines and offsets -------------------------------------------------------

const plan = ['## Plan', '', 'Change `run()` to retry **twice**.', 'Keep the logs.'].join('\n')
const lines = ak.planLines(plan)
assert.deepEqual(lines, ['## Plan', '', 'Change `run()` to retry **twice**.', 'Keep the logs.'])

const starts = ak.lineStarts(lines)
assert.deepEqual(starts, [0, 8, 9, 44])
assert.deepEqual(ak.pointOfOffset(starts, lines, 9), { line: 2, col: 0 })
assert.deepEqual(ak.pointOfOffset(starts, lines, 16), { line: 2, col: 7 })
assert.deepEqual(ak.pointOfOffset(starts, lines, 44), { line: 3, col: 0 })
assert.equal(ak.offsetOfPoint(starts, lines, { line: 2, col: 7 }), 16)
assert.deepEqual(ak.pointOfOffset(starts, lines, 999), { line: 3, col: lines[3].length })
assert.deepEqual(ak.pointOfOffset(starts, lines, 0), { line: 0, col: 0 })

// -- Block parsing -----------------------------------------------------------

const doc = [
  '# Title',
  '',
  'First paragraph line.',
  'Second paragraph line.',
  '',
  '- one',
  '- two',
  '',
  '1. ordered',
  '',
  '> quoted',
  '',
  '| a | b |',
  '| --- | --- |',
  '| 1 | 2 |',
  '',
  '```js',
  'const a = 1',
  '```',
  '',
  '---',
].join('\n')
const blocks = ak.toBlocks(ak.planLines(doc))
assert.deepEqual(
  blocks.map((block) => [block.type, block.from, block.to]),
  [
    ['heading', 1, 1],
    ['paragraph', 3, 4],
    ['list', 6, 7],
    ['list', 9, 9],
    ['quote', 11, 11],
    ['table', 13, 15],
    ['code', 17, 19],
    ['hr', 21, 21],
  ],
)
assert.equal(blocks[0].level, 1)
assert.equal(blocks[2].ordered, false)
assert.equal(blocks[3].ordered, true)
assert.equal(blocks[6].lang, 'js')
assert.equal(blocks[6].bodyFrom, 18)

// -- Inline runs -------------------------------------------------------------

const inlineText = 'Change `run()` to retry **twice**.'
const runs = ak.inlineRuns(inlineText, 100)
assert.deepEqual(
  runs.map((run) => [run.style, run.text, run.start]),
  [
    ['plain', 'Change ', 100],
    ['code', 'run()', 108],
    ['plain', ' to retry ', 114],
    ['strong', 'twice', 126],
    ['plain', '.', 133],
  ],
)
const linkRuns = ak.inlineRuns('see [docs](https://x.test/a) now', 0)
assert.deepEqual(linkRuns.map((run) => run.style), ['plain', 'link', 'plain'])
assert.equal(linkRuns[1].text, 'docs')
assert.equal(linkRuns[1].start, 5)
assert.equal(linkRuns[1].href, 'https://x.test/a')

// -- Painting ----------------------------------------------------------------

const singleComments = [{ id: 'c1', start: { line: 2, col: 0 }, end: { line: 2, col: 6 }, note: 'a' }]
const orderedSingle = ak.orderComments(lines, singleComments)
const painted = ak.paintRun(lines[2], starts[2], orderedSingle)
assert.deepEqual(painted.map((segment) => segment.text), ['Change', ' `run()` to retry **twice**.'])
assert.deepEqual(painted[0].ids, [1])
assert.deepEqual(painted[1].ids, [])
assert.equal(painted[0].abs, starts[2])

const overlap = [
  { id: 'a', start: { line: 2, col: 0 }, end: { line: 2, col: 11 }, note: 'first' },
  { id: 'b', start: { line: 2, col: 7 }, end: { line: 2, col: 20 }, note: 'second' },
]
const paintedBoth = ak.paintRun(lines[2], starts[2], ak.orderComments(lines, overlap))
assert.deepEqual(paintedBoth.map((segment) => segment.ids), [[1], [1, 2], [2], []])

// A run that starts mid-line only paints its own slice: this is what keeps
// inline Markdown from shifting the anchor.
const boldRun = ak.inlineRuns(lines[2], starts[2]).find((run) => run.style === 'strong')
assert.equal(boldRun.text, 'twice')
const insideBold = [{ id: 'c', start: { line: 2, col: 26 }, end: { line: 2, col: 31 }, note: 'inside' }]
const paintedBold = ak.paintRun(boldRun.text, boldRun.start, ak.orderComments(lines, insideBold))
assert.deepEqual(paintedBold.map((segment) => segment.text), ['twice'])
assert.deepEqual(paintedBold.map((segment) => segment.ids), [[1]])

// -- Anchors and quotes ------------------------------------------------------

const across = { start: { line: 2, col: 7 }, end: { line: 3, col: 4 } }
assert.equal(ak.quoteOf(lines, across, 200), '`run()` to retry **twice**. Keep')
assert.equal(ak.lineLabel(4, 4), '5')
assert.equal(ak.lineLabel(4, 6), '5-7')
assert.deepEqual(ak.normalizeAnchor(lines, { start: { line: 0, col: 0 }, end: { line: 99, col: 99 } }), {
  start: { line: 0, col: 0 },
  end: { line: 3, col: lines[3].length },
})
const collapsed = ak.normalizeAnchor(lines, { start: { line: 3, col: 2 }, end: { line: 3, col: 2 } })
assert.deepEqual(collapsed, { start: { line: 3, col: 2 }, end: { line: 3, col: 3 } })

// -- Feedback text -----------------------------------------------------------

const labels = {
  heading: '对计划的评论',
  quoteLabel: '原文：',
  noteLabel: '意见：',
  lineLabel: (from, to) => `第 ${from + 1}–${to + 1} 行`,
  title: '计划',
  requestActivity: '补一张活动图，针对：{title}。',
  requestSequence: '补一张时序图，针对：{title}。',
}
const comments = [
  { id: 'late', start: { line: 3, col: 0 }, end: { line: 3, col: 4 }, note: 'later' },
  { id: 'early', start: { line: 2, col: 0 }, end: { line: 2, col: 6 }, note: 'earlier' },
]
const markdown = ak.buildFeedbackMarkdown(comments, lines, labels)
assert.match(markdown, /^## 对计划的评论/)
assert.ok(markdown.indexOf('earlier') < markdown.indexOf('later'))
assert.match(markdown, /1\. 第 3–3 行/)
assert.match(markdown, /2\. 第 4–4 行/)
assert.match(markdown, /原文：「Change」/)
assert.match(markdown, /意见：earlier/)
assert.equal(ak.buildFeedbackMarkdown([], lines, labels), null)
assert.equal(ak.diagramRequest(labels, 'activity', '计划'), '补一张活动图，针对：计划。')
assert.equal(ak.diagramRequest(labels, 'sequence', ''), '补一张时序图，针对：计划。')

// -- Tables ------------------------------------------------------------------

const cells = ak.tableCells('| a | b |')
assert.deepEqual(cells, [{ text: 'a', base: 2 }, { text: 'b', base: 6 }])
assert.deepEqual(ak.tableCells('plain'), [{ text: 'plain', base: 0 }])

console.log('comment language: 41 assertions passed')
