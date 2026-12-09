/**
 * Browser half of the Antigravity kit.
 *
 * 1. Plan review workbench: the shipped card keeps Approve / Discuss; this plugin
 *    opens a sidebar tab that renders the plan as Markdown, and any text
 *    selection can carry an inline comment: yellow highlight, numbered badge, and
 *    an ordered comment list that jumps back to the anchor. Submitting sends the
 *    comments (quoted original text + note, ordered by position) through the live
 *    pending question, so the model reads per-passage feedback without any change
 *    to the shipped plan-mode package. The workbench also remembers where every
 *    rendered character came from (`data-s`), so a selection in rendered text
 *    still maps onto the source line and column the model reads.
 * 2. Walkthrough browser for the baselines written by the host half.
 *
 * Written as plain JS against the Browser module table: no Harness client packages
 * are imported (their internals change without notice), only `react`. Diagrams are
 * mermaid renders of fenced blocks, loaded from the route the host half serves.
 */

const NS = 'antigravity-kit'
const STUDIO_ID = 'dsh-plan-workbench/studio'
const HISTORY_ID = 'dsh-plan-workbench/history'
const WALKTHROUGH_ID = 'dsh-plan-workbench/walkthrough'
const OBSERVER_ID = 'dsh-plan-workbench/observer'
const STUDIO_PATTERN = /^dsh-resource:\/\/plan-studio\/[^/?#]+(?:\/[^/?#]+){1,2}$/
const WALKTHROUGH_PATTERN = /^dsh-resource:\/\/walkthrough\/[^/?#]+(?:\/[^/?#]+)?$/
const STUDIO_KIND = 'plan-studio'
const WALKTHROUGH_KIND = 'walkthrough'
// The built-in plan preview owns kind `plan` as its builtin band; an extension in
// the same kind shadows it (RANKS.extension 3 > builtin 2), which is how the
// workbench can take over the review address the shipped card already opens.
const REVIEW_PATTERN = /^dsh-resource:\/\/plan-review\/[^/?#]+\/[^/?#]+$/
const PREFERENCE_KEY = 'dsh.antigravity.planReviewOpen'
const COMMENTS_PIN_KEY = 'dsh.antigravity.commentsPinned'
const CLIENT_BUILD = 'ak19'
// Where a pending plan review opens: `workbench` takes over the shipped preview
// address, `builtin` leaves the stock read-only tab alone.
let reviewMode = 'workbench'
const MERMAID_URL = '/antigravity-kit/mermaid.js'
const MERMAID_TIMEOUT_MS = 15000

// Assigned by the factory, so the components below can build elements.
let React
let h

// Filled by apply() so the Node harness can drive the two openers apart.
const openers = { review: null, workbench: null }

// -- Copy --------------------------------------------------------------------

const EN = {
  'meta.title': 'Antigravity Kit',
  'meta.description': 'Inline plan review workbench and per-turn change baselines.',
  'meta.detail': 'Comment on plan passages inline, then read each turn\'s change baseline in the sidebar.',
  'studio.title': 'Plan review',
  'studio.subtitle': 'Select any passage of the plan to comment on it.',
  'studio.open': 'Open Workbench',
  'studio.openMode': 'Open reviews with',
  'studio.openModeWorkbench': 'Workbench',
  'studio.openModeBuiltin': 'Built-in preview',
  'studio.openModeHint': 'Where the plan review opens. Switches immediately.',
  'studio.comment': 'Comment',
  'studio.commentPlaceholder': 'What should change here?',
  'studio.saveHint': 'Enter saves | Shift+Enter adds a line | Esc cancels',
  'studio.save': 'Save',
  'studio.cancel': 'Cancel',
  'studio.edit': 'Edit',
  'studio.delete': 'Delete',
  'studio.clear': 'Clear comments',
  'studio.listTitle': 'Comments',
  'studio.pin': 'Pin the comment list',
  'studio.unpin': 'Unpin the comment list',
  'studio.commentsRail': 'Comments',
  'studio.noComments': 'No comments yet - select plan text to annotate it.',
  'studio.lineRange': 'line {range}',
  'studio.quote': 'Passage:',
  'studio.note': 'Comment:',
  'studio.feedbackHeading': 'Comments on the plan',
  'studio.approveBlocked': 'Approve is disabled while comments exist - submit the comments instead.',
  'studio.approve': 'Approve and implement',
  'studio.requestChanges': 'Submit comments',
  'studio.sending': 'Submitting...',
  'studio.sent': 'Submitted. The review is back with the model.',
  'studio.stale': 'This review is no longer pending.',
  'studio.noFeedback': 'This review cannot carry written feedback.',
  'studio.expired': 'This plan review is no longer available.',
  'studio.panelFailed': 'The workbench failed to render',
  'studio.diagram': 'Add diagram',
  'studio.diagramTitle': 'Add a mermaid diagram',
  'studio.diagramActivity': 'Activity diagram (default)',
  'studio.diagramSequence': 'Sequence diagram',
  'studio.diagramHint': 'The plan is rewritten: the workbench closes and the model redraws the plan with the diagram.',
  'studio.requestActivity': 'Please add a mermaid activity diagram to this plan, showing how program execution changes before and after the change, for: {title}. Draw the current flow and the flow after the plan in one diagram, keep node labels short, and do not paste implementation code.',
  'studio.requestSequence': 'Please add a mermaid sequence diagram to this plan, showing how the call sequence changes before and after the change, for: {title}. Name the participants after the real actors, keep message labels short, and do not paste implementation code.',
  'mermaid.loading': 'Rendering diagram...',
  'mermaid.failed': 'The diagram could not be rendered.',
  'mermaid.retry': 'Retry',
  'studio.historyTitle': 'Plan history',
  'studio.historyOpen': 'Plan history',
  'studio.historyPick': 'Pick a submitted plan',
  'studio.historyEmpty': 'This session has no submitted plans.',
  'studio.historyLoading': 'Reading the session...',
  'studio.historyFailed': 'The session feed could not be read.',
  'studio.historyRetry': 'Retry',
  'studio.historyTruncated': 'Scanned the most recent {count} events; older plans are not listed.',
  'studio.historyBack': 'Back to the list',
  'studio.historySend': 'Send comments for a new plan review',
  'studio.historyIntro': 'Inline comments on the plan from turn {turn} ({title}). Revise the plan accordingly and submit the revision for review with exit_plan_mode; do not start the work before I approve it.',
  'studio.historyUnavailable': 'This client offers no session input channel, so a new turn cannot be started.',
  'studio.historyRejected': 'The turn was not accepted.',
  'studio.historyTurn': 'Turn {turn}',
  'walkthrough.title': 'Walkthrough',
  'walkthrough.open': 'Changes',
  'walkthrough.loading': 'Loading...',
  'walkthrough.empty': 'No baselines for this session yet.',
  'walkthrough.failed': 'The baselines could not be read.',
  'walkthrough.turnLabel': 'Turn {turn}',
  'walkthrough.files': 'files',
}

const ZH = {
  'meta.title': 'Antigravity 套件',
  'meta.description': '计划内联批注工作台，以及每轮修改的变更基线。',
  'meta.detail': '直接在计划原文上选中批注，再在侧边栏回看每一轮的变更基线。',
  'studio.title': '计划评审',
  'studio.subtitle': '选中计划原文的任意片段即可批注。',
  'studio.open': '打开工作台',
  'studio.openMode': '打开方式',
  'studio.openModeWorkbench': '工作台',
  'studio.openModeBuiltin': '内置预览',
  'studio.openModeHint': '计划评审打开的位置，切换立即生效。',
  'studio.comment': '评论',
  'studio.commentPlaceholder': '这里要怎么改？',
  'studio.saveHint': 'Enter 保存，Shift+Enter 换行，Esc 取消',
  'studio.save': '保存',
  'studio.cancel': '取消',
  'studio.edit': '编辑',
  'studio.delete': '删除',
  'studio.clear': '清空评论',
  'studio.listTitle': '评论',
  'studio.pin': '钉住评论列表',
  'studio.unpin': '取消钉住评论列表',
  'studio.commentsRail': '评论',
  'studio.noComments': '还没有评论，选中计划原文就能批注。',
  'studio.lineRange': '第 {range} 行',
  'studio.quote': '原文：',
  'studio.note': '意见：',
  'studio.feedbackHeading': '对计划的评论',
  'studio.approveBlocked': '有评论时不能直接批准，请改为提交评论。',
  'studio.approve': '批准并实施',
  'studio.requestChanges': '提交评论',
  'studio.sending': '提交中...',
  'studio.sent': '已提交，评审已回传给模型。',
  'studio.stale': '这条评审已经不再等待回答。',
  'studio.noFeedback': '这条评审不能携带文字反馈。',
  'studio.expired': '这条计划评审已经失效。',
  'studio.panelFailed': '工作台渲染失败',
  'studio.diagram': '补充示意图',
  'studio.diagramTitle': '补一张 mermaid 示意图',
  'studio.diagramActivity': '活动图（默认）',
  'studio.diagramSequence': '时序图',
  'studio.diagramHint': '计划会被改写：工作台关闭，由模型把图补进计划。',
  'studio.requestActivity': '请在这份计划里补一张 mermaid 活动图，说明改动前后的程序执行变化，针对：{title}。把现状流程和方案实施后的流程画在同一张图里，节点用中文短句，不要贴实现代码。',
  'studio.requestSequence': '请在这份计划里补一张 mermaid 时序图，说明改动前后的调用时序变化，针对：{title}。参与者用实际角色命名，消息用中文短句，不要贴实现代码。',
  'mermaid.loading': '正在渲染示意图...',
  'mermaid.failed': '示意图渲染失败。',
  'mermaid.retry': '重试',
  'studio.historyTitle': '历史计划评注',
  'studio.historyOpen': '历史计划',
  'studio.historyPick': '选择一个已提交的计划',
  'studio.historyEmpty': '本会话还没有已提交的计划。',
  'studio.historyLoading': '正在读取会话...',
  'studio.historyFailed': '读取会话事件失败。',
  'studio.historyRetry': '重试',
  'studio.historyTruncated': '只扫描了最近的 {count} 条事件，更早的计划未列出。',
  'studio.historyBack': '返回列表',
  'studio.historySend': '提交评论，重新审阅计划',
  'studio.historyIntro': '以下是对第 {turn} 轮计划《{title}》的内联批注。请据此修订计划，并用 exit_plan_mode 重新提交修订后的计划供我审阅；在我批准前不要开始实施。',
  'studio.historyUnavailable': '当前界面不提供会话输入通道，无法开启新一轮。',
  'studio.historyRejected': '新一轮没有被接受。',
  'studio.historyTurn': '第 {turn} 轮',
  'walkthrough.title': '变更基线',
  'walkthrough.open': '更改',
  'walkthrough.loading': '加载中...',
  'walkthrough.empty': '这个会话还没有生成变更基线。',
  'walkthrough.failed': '读取变更基线失败。',
  'walkthrough.turnLabel': '第 {turn} 轮',
  'walkthrough.files': '个文件',
}

// -- Styles ------------------------------------------------------------------

const CSS = `
[data-dsh-ak="studio"]{display:flex;flex-direction:column;gap:12px;height:100%;min-height:0;padding:16px 18px;box-sizing:border-box;color:var(--dsw-alias-text-primary);font-size:13px}
[data-dsh-ak="studio"] .dsh-ak-head{display:flex;flex-direction:column;gap:4px;flex:none}
[data-dsh-ak="studio"] .dsh-ak-head h2{margin:0;font-size:15px;font-weight:600}
[data-dsh-ak="studio"] .dsh-ak-head p{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-text-tertiary,#8a8a8a)}
.dsh-ak-workbench{display:flex;gap:14px;flex:1;min-height:0}
.dsh-ak-plan{flex:1;min-width:0;overflow:auto;padding:12px 14px;border-radius:10px;border:1px solid var(--dsw-alias-border-secondary,rgba(0,0,0,.12));background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.02));line-height:1.7;word-break:break-word}
.dsh-ak-doc{display:flex;flex-direction:column;gap:8px}
.dsh-ak-h1{font-size:18px;font-weight:700;margin:6px 0 0}
.dsh-ak-h2{font-size:16px;font-weight:700;margin:6px 0 0}
.dsh-ak-h3{font-size:14px;font-weight:700;margin:4px 0 0}
.dsh-ak-h4{font-size:13px;font-weight:700;margin:4px 0 0}
.dsh-ak-p{margin:0;white-space:pre-wrap}
.dsh-ak-list{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:2px}
.dsh-ak-quote{margin:0;padding:4px 0 4px 10px;border-left:3px solid var(--dsw-alias-border-secondary,rgba(0,0,0,.16));color:var(--dsw-alias-text-secondary);white-space:pre-wrap}
.dsh-ak-hr{border:0;border-top:1px solid var(--dsw-alias-border-secondary,rgba(0,0,0,.16));margin:6px 0}
.dsh-ak-code{margin:0;padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-primary,#fff);border:1px solid var(--dsw-alias-border-secondary,rgba(0,0,0,.1));overflow:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.55;white-space:pre}
.dsh-ak-table{border-collapse:collapse;font-size:12px}
.dsh-ak-table th,.dsh-ak-table td{border:1px solid var(--dsw-alias-border-secondary,rgba(0,0,0,.12));padding:4px 8px;text-align:left;vertical-align:top}
.dsh-ak-table th{font-weight:600;background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.02))}
.dsh-ak-run{white-space:inherit}
.dsh-ak-mark{padding:0 1px;border-radius:2px;background:var(--dsw-alias-state-warning-bg,rgba(250,204,21,.35));color:inherit}
.dsh-ak-run--hover .dsh-ak-mark{background:var(--dsw-alias-state-warning-bg-hover,rgba(250,204,21,.62))}
.dsh-ak-run--active .dsh-ak-mark{outline:2px solid var(--dsw-alias-state-warning-primary,#f59e0b);border-radius:2px}
.dsh-ak-badge{margin-left:2px;padding:0 3px;border-radius:5px;background:var(--dsw-alias-state-warning-primary,#f59e0b);color:#fff;font-size:10px;font-weight:600;line-height:1.4;vertical-align:super}
.dsh-ak-diagram{display:flex;flex-direction:column;gap:6px;overflow:auto;padding:8px;border-radius:8px;border:1px solid var(--dsw-alias-border-secondary,rgba(0,0,0,.1));background:var(--dsw-alias-bg-primary,#fff)}
.dsh-ak-diagram svg{max-width:100%;height:auto}
.dsh-ak-comments{width:240px;flex:none;display:flex;flex-direction:column;gap:8px;min-height:0}
.dsh-ak-comments--collapsed{width:36px;align-items:center;gap:6px;padding:4px 0;border-left:1px solid var(--dsw-alias-border-secondary,rgba(0,0,0,.12))}
.dsh-ak-comments-head{flex:none;display:flex;align-items:center;gap:8px;font-size:12px;font-weight:600;color:var(--dsw-alias-text-secondary)}
.dsh-ak-pin{display:inline-flex;align-items:center;justify-content:center;flex:none;width:24px;height:24px;margin-inline-start:auto;padding:0;border:0;border-radius:6px;background:none;color:var(--dsw-alias-text-secondary);cursor:pointer}
.dsh-ak-pin:hover{background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.06));color:var(--dsw-alias-text-primary,inherit)}
.dsh-ak-pin[aria-pressed='true']{color:var(--dsw-alias-state-warning-primary,#f59e0b)}
.dsh-ak-rail{display:flex;flex-direction:column;align-items:center;gap:8px;width:100%;padding:6px 0;border:0;border-radius:6px;background:none;color:var(--dsw-alias-text-secondary);cursor:pointer}
.dsh-ak-rail:hover{background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.06));color:var(--dsw-alias-text-primary,inherit)}
.dsh-ak-rail-label{writing-mode:vertical-rl;font-size:12px;letter-spacing:.08em}
.dsh-ak-rail-count{padding:0 5px;border:1px solid currentColor;border-radius:999px;font-size:11px;line-height:1.5}
.dsh-ak-comments-body{display:flex;flex-direction:column;gap:8px;overflow:auto;min-height:0}
.dsh-ak-comment{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-secondary,rgba(0,0,0,.12));background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.02));cursor:pointer}
.dsh-ak-comment--hover{border-color:var(--dsw-alias-state-warning-primary,#f59e0b)}
.dsh-ak-comment-head{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--dsw-alias-text-tertiary,#8a8a8a)}
.dsh-ak-comment-index{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:var(--dsw-alias-state-warning-primary,#f59e0b);color:#fff;font-weight:600}
.dsh-ak-comment-quote{display:-webkit-box;overflow:hidden;font-size:12px;line-height:1.5;color:var(--dsw-alias-text-tertiary,#8a8a8a);-webkit-line-clamp:3;-webkit-box-orient:vertical}
.dsh-ak-comment-note{font-size:12px;line-height:1.55;white-space:pre-wrap;word-break:break-word}
.dsh-ak-comment-actions{display:flex;gap:10px}
.dsh-ak-link{padding:0;border:0;background:none;font-size:12px;color:var(--dsw-alias-text-secondary);cursor:pointer}
.dsh-ak-link:disabled{opacity:.5;cursor:default}
.dsh-ak-float{position:fixed;z-index:60;display:flex;transform:translateX(-50%)}
.dsh-ak-float-button{padding:5px 12px;border-radius:999px;border:1px solid var(--dsw-alias-border-secondary,rgba(0,0,0,.16));background:var(--dsw-alias-bg-elevated,#fff);color:var(--dsw-alias-text-primary);font-size:12px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.16)}
.dsh-ak-composer{display:flex;width:260px;flex-direction:column;gap:6px;padding:8px;border-radius:10px;border:1px solid var(--dsw-alias-border-secondary,rgba(0,0,0,.16));background:var(--dsw-alias-bg-elevated,#fff);box-shadow:0 6px 20px rgba(0,0,0,.18)}
.dsh-ak-float-textarea{width:100%;box-sizing:border-box;resize:vertical;padding:6px 8px;border-radius:8px;border:1px solid var(--dsw-alias-border-secondary,rgba(0,0,0,.16));background:var(--dsw-alias-bg-primary,#fff);color:inherit;font:inherit;font-size:12px;line-height:1.5}
.dsh-ak-float-hint{font-size:11px;color:var(--dsw-alias-text-tertiary,#8a8a8a)}
.dsh-ak-float-actions{display:flex;justify-content:flex-end;gap:8px}
.dsh-ak-foot{display:flex;flex:none;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}
.dsh-ak-foot-start,.dsh-ak-foot-end{display:flex;flex-wrap:wrap;align-items:center;gap:8px;position:relative}
.dsh-ak-panel{position:absolute;bottom:calc(100% + 8px);left:0;z-index:60;display:flex;width:230px;flex-direction:column;gap:6px;padding:10px;border-radius:10px;border:1px solid var(--dsw-alias-border-secondary,rgba(0,0,0,.16));background:var(--dsw-alias-bg-elevated,#fff);box-shadow:0 8px 24px rgba(0,0,0,.18)}
.dsh-ak-panel-title{font-size:12px;font-weight:600}
.dsh-ak-button{padding:6px 14px;border-radius:8px;border:1px solid var(--dsw-alias-border-secondary,rgba(0,0,0,.16));background:var(--dsw-alias-bg-elevated,#fff);color:var(--dsw-alias-text-primary);font:inherit;font-size:12px;cursor:pointer}
.dsh-ak-button:disabled{opacity:.5;cursor:default}
.dsh-ak-seatbutton{display:inline-flex;align-items:center;gap:4px;flex:none;height:24px;margin-inline:6px;padding:0 6px;border:none;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-state-business-primary,inherit);font-size:12px;line-height:1;cursor:pointer;white-space:nowrap}
.dsh-ak-seatbutton:hover:not(:disabled){background:var(--dsw-alias-state-business-tertiary,rgba(0,0,0,.06))}
.dsh-ak-seatbutton:disabled{opacity:.5;cursor:default}
.dsh-ak-seatbutton svg{display:block;width:14px;height:14px;flex:none}
.dsh-ak-seatbutton-text{display:inline-block}
.dsh-ak-modetoggle{display:inline-flex;align-items:center;gap:6px;margin-top:6px;font-size:12px;color:var(--dsw-alias-text-secondary,inherit)}
.dsh-ak-modetoggle button{height:22px;padding:0 8px;border:1px solid var(--dsw-alias-separator,rgba(0,0,0,.12));border-radius:999px;background:transparent;color:inherit;font-size:12px;cursor:pointer}
.dsh-ak-modetoggle button[data-on]{border-color:var(--dsw-alias-state-business-primary,currentColor);color:var(--dsw-alias-state-business-primary,currentColor)}
.dsh-ak-button--primary{background:var(--dsw-alias-state-success-primary,#16a34a);border-color:transparent;color:#fff}
.dsh-ak-note{font-size:11px;color:var(--dsw-alias-text-tertiary,#8a8a8a)}
.dsh-ak-error{font-size:12px;color:var(--dsw-alias-state-error-primary,#dc2626)}
.dsh-ak-empty{padding:16px 0;text-align:center;font-size:12px;color:var(--dsw-alias-text-tertiary,#8a8a8a)}
.dsh-ak-rows{display:flex;flex-direction:column;gap:8px}
.dsh-ak-row{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-secondary,rgba(0,0,0,.12));background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.02));color:inherit;text-align:left;font:inherit;cursor:pointer}
.dsh-ak-row-title{font-size:12px;font-weight:600}
.dsh-ak-row-meta{font-size:11px;color:var(--dsw-alias-text-tertiary,#8a8a8a)}
`

// -- Remote results ----------------------------------------------------------

/** Peel the `{ ok, result }` envelopes the client bridge adds. */
function unwrapResult(value) {
  let current = value
  for (let depth = 0; depth < 4; depth += 1) {
    if (current === null || typeof current !== 'object') return current
    if (current.ok === false) return undefined
    if (current.result !== undefined) {
      current = current.result
      continue
    }
    if (current.data !== undefined) {
      current = current.data
      continue
    }
    return current
  }
  return current
}

function textOfResult(value) {
  const result = unwrapResult(value)
  if (typeof result === 'string') return result
  if (result !== null && typeof result === 'object' && typeof result.content === 'string') return result.content
  return undefined
}

function fileAddress(sessionId, relativePath) {
  const escaped = String(relativePath)
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/')
  return `dsh-resource://file/session/${encodeURIComponent(String(sessionId))}/${escaped}`
}

// -- Plan text and comment anchors (pure: no DOM, no React) -------------------

/** Split plan text into display lines; the line index is the anchor's row. */
function planLines(plan) {
  const text = plan === undefined || plan === null ? '' : String(plan)
  return text.split(/\r?\n/)
}

/** Absolute source offset at which each line starts. */
function lineStarts(lines) {
  const starts = []
  let offset = 0
  for (const line of lines) {
    starts.push(offset)
    offset += line.length + 1
  }
  return starts
}

/** Source offset to the `{ line, col }` an anchor stores. */
function pointOfOffset(starts, lines, offset) {
  if (starts.length === 0) return { line: 0, col: 0 }
  const limit = Math.max(0, Math.min(offset, starts[starts.length - 1] + lines[lines.length - 1].length))
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (starts[middle] <= limit) low = middle
    else high = middle - 1
  }
  return { line: low, col: Math.min(limit - starts[low], lines[low].length) }
}

/** `{ line, col }` back to a source offset; out-of-range points clamp. */
function offsetOfPoint(starts, lines, point) {
  if (starts.length === 0) return 0
  const line = Math.max(0, Math.min(point.line, lines.length - 1))
  const col = Math.max(0, Math.min(point.col, lines[line].length))
  return starts[line] + col
}

/** Clamp an anchor to the plan text and keep it non-empty. */
function normalizeAnchor(lines, anchor) {
  const last = lines.length - 1
  const clampLine = (line) => Math.max(0, Math.min(line, last))
  const clampCol = (line, col) => Math.max(0, Math.min(col, lines[line].length))
  const startLine = clampLine(anchor.start.line)
  const endLine = clampLine(anchor.end.line)
  const startCol = clampCol(startLine, anchor.start.col)
  const endCol = clampCol(endLine, anchor.end.col)
  if (endLine > startLine || (endLine === startLine && endCol > startCol)) {
    return { start: { line: startLine, col: startCol }, end: { line: endLine, col: endCol } }
  }
  const text = lines[startLine] === undefined ? '' : lines[startLine]
  if (startCol < text.length) return { start: { line: startLine, col: startCol }, end: { line: startLine, col: startCol + 1 } }
  if (startLine < last) return { start: { line: startLine, col: 0 }, end: { line: startLine + 1, col: 0 } }
  if (startCol > 0) return { start: { line: startLine, col: startCol - 1 }, end: { line: startLine, col: startCol } }
  return { start: { line: startLine, col: 0 }, end: { line: startLine, col: 0 } }
}

/** Comments ordered by source position, each carrying its absolute range. */
function orderComments(lines, comments) {
  const starts = lineStarts(lines)
  return comments
    .map((comment) => ({
      ...comment,
      absFrom: offsetOfPoint(starts, lines, comment.start),
      absTo: offsetOfPoint(starts, lines, comment.end),
    }))
    .sort((a, b) => a.absFrom - b.absFrom || a.absTo - b.absTo)
}

/** The original text an anchor covers, single-spaced and clipped. */
function quoteOf(lines, anchor, limit) {
  const from = Math.max(0, Math.min(anchor.start.line, lines.length - 1))
  const to = Math.max(from, Math.min(anchor.end.line, lines.length - 1))
  if (from === to) return clip(lines[from].slice(anchor.start.col, Math.max(anchor.start.col + 1, anchor.end.col)), limit)
  const head = lines[from].slice(anchor.start.col)
  const tail = lines[to].slice(0, anchor.end.col)
  return clip([head, ...lines.slice(from + 1, to), tail].join(' '), limit)
}

function clip(source, limit) {
  const text = source.replace(/\s+/g, ' ').trim()
  if (text.length <= limit) return text
  return `${text.slice(0, limit)}...`
}

/** `{ range }` for a comment's anchor, one line or a span. */
function lineLabel(from, to) {
  const start = from + 1
  const end = to + 1
  return start === end ? String(start) : `${start}-${end}`
}

/** The feedback text the model reads; null when no comment is worth sending. */
// The comment column starts collapsed so the plan gets the width; the pin
// remembers whatever the user chose last, and anything unreadable means
// "collapsed" because that is the default.
function pinnedOf(stored) {
  return stored === '1'
}

function commentsAsideClass(pinned) {
  return pinned ? 'dsh-ak-comments' : 'dsh-ak-comments dsh-ak-comments--collapsed'
}

// One auto-open per review request: a user who closes the workbench should not
// see it spring back on the next render of the same card. Reset by a reload.
const autoOpened = new Set()

function shouldAutoOpenReview(mode, reviewId, requestKey, pending) {
  if (mode !== 'workbench') return false
  if (pending !== true) return false
  const key = `${String(reviewId)}:${String(requestKey)}`
  if (autoOpened.has(key)) return false
  autoOpened.add(key)
  return true
}

// Whether a node sits inside another one, walking the parent chain. Used to tell
// a click or scroll that belongs to the comment box from one that does not: the
// old check only covered mousedown, so pasting text (which scrolls the box's own
// textarea) closed the box through the window scroll listener.
function insideNode(ancestor, node) {
  if (ancestor === null || ancestor === undefined || node === null || node === undefined) return false
  let current = node
  for (let guard = 0; guard < 64 && current !== null && current !== undefined; guard += 1) {
    if (current === ancestor) return true
    current = current.parentNode
  }
  return false
}

// A layout tab record names its resource in one of several places depending on
// how it was opened (seeded tabs carry `contentId`, resource tabs the address
// itself), so every candidate is checked instead of trusting one field.
// `tabsIn` reads the committed layout of one Session, so it keeps working
// while another Session is mounted (which is what `close`/`active` assume).
function sessionTabs(right, sessionId) {
  if (right === undefined || right === null || typeof right.tabsIn !== 'function') return []
  try {
    const tabs = right.tabsIn(sessionId)
    return Array.isArray(tabs) ? tabs : []
  } catch (failure) {
    console.warn('[antigravity-kit] tabsIn failed', failure)
    return []
  }
}

// Closing by id alone closes in whichever Session is mounted; naming the
// Session as well is what the shipped call sites do.
function closeTabIn(right, sessionId, tab) {
  if (tab === null || typeof tab !== 'object' || typeof tab.id !== 'string') return false
  try {
    if (typeof right.closeIn === 'function') right.closeIn(sessionId, tab.id)
    else right.close(tab.id)
    return true
  } catch (failure) {
    console.warn('[antigravity-kit] close tab failed', failure)
    return false
  }
}

function tabAddressesOf(tab) {
  if (tab === null || typeof tab !== 'object') return []
  const navigation = tab.navigation
  const nested = tab.tab
  const candidates = [
    tab.contentId,
    tab.address,
    navigation !== null && typeof navigation === 'object' ? navigation.address : undefined,
    nested !== null && typeof nested === 'object' ? nested.address : undefined,
  ]
  return candidates.filter((value) => typeof value === 'string')
}

function planReviewTabsOf(right, sessionId) {
  const prefix = `dsh-resource://plan-review/${encodeURIComponent(String(sessionId))}/`
  return sessionTabs(right, sessionId).filter((tab) => {
    if (tab === null || typeof tab !== 'object') return false
    if (tab.kind === 'plan') return true
    return tabAddressesOf(tab).some((address) => address.startsWith(prefix))
  })
}

function planReviewTabOf(right, sessionId) {
  return planReviewTabsOf(right, sessionId)[0]
}

// The shipped preview opens its own tab for every pending review, so in
// workbench mode that duplicate is either hidden behind ours or sits beside
// it. Only plan-review addresses of this session are ever closed.
function retireShippedPreview(right, sessionId) {
  if (right === undefined || right === null) return false
  let closed = false
  for (const tab of planReviewTabsOf(right, sessionId)) {
    if (closeTabIn(right, sessionId, tab)) closed = true
  }
  return closed
}

// Printed once when a preview tab survives every retry: it names the fields
// this build actually uses, which is the only reliable way to match them.
function describeSidebarTabs(right, sessionId) {
  return sessionTabs(right, sessionId).map((tab) => ({
    id: tab === null || typeof tab !== 'object' ? undefined : tab.id,
    kind: tab === null || typeof tab !== 'object' ? undefined : tab.kind,
    addresses: tabAddressesOf(tab),
  }))
}

function buildFeedbackMarkdown(comments, lines, labels) {
  if (comments.length === 0) return null
  const ordered = orderComments(lines, comments)
  const blocks = [`## ${labels.heading}`]
  ordered.forEach((comment, index) => {
    blocks.push(
      [
        `${index + 1}. ${labels.lineLabel(comment.start.line, comment.end.line)}`,
        `${labels.quoteLabel}「${quoteOf(lines, comment, 300)}」`,
        `${labels.noteLabel}${comment.note}`,
      ].join('\n'),
    )
  })
  return blocks.join('\n\n')
}

/** The review feedback that asks for a before/after diagram. */
function diagramRequest(labels, kind, title) {
  const template = kind === 'sequence' ? labels.requestSequence : labels.requestActivity
  const subject = title === undefined || title === '' ? labels.title : title
  return template.replace('{title}', subject)
}

// -- Plan history (pure) ------------------------------------------------------

const PLAN_SCAN_PAGES = 40
const PLAN_SCAN_EVENTS = 4000

// A submitted plan is a `exit_plan_mode` tool call whose markdown carries an H1
// title: the same rule the shipped plan provider applies, minus the lookup.
function submittedPlanOf(event) {
  if (event === null || event === undefined || typeof event !== 'object') return undefined
  if (event.type !== 'tool/call' && event.type !== 'tool/ptc-dispatch' && event.type !== 'tool/ptc-dispatch-start') return undefined
  const data = event.data
  if (data === null || data === undefined || data.name !== 'exit_plan_mode') return undefined
  let args
  try {
    args = typeof data.arguments === 'string' ? JSON.parse(data.arguments) : data.arguments
  } catch {
    return undefined
  }
  if (args === null || args === undefined || typeof args.plan !== 'string') return undefined
  const markdown = args.plan
  const title = /^#\s+(\S[^\r\n]*)/.exec(markdown.trim())
  if (title === null) return undefined
  return {
    callId: event.type === 'tool/call' ? data.callId : data.subCallId,
    turn: data.turn,
    title: title[1],
    markdown,
  }
}

// Walks the committed feed newest-first until a page runs out, collecting plans.
// Mirrors the shipped plan provider: one page fixes the cut at the current log end
// and later pages walk back from it, so a page signature is never guessed.
async function collectPlans(remote, sessionId, signal) {
  const plans = []
  const seen = new Set()
  const rows = []
  const take = (records) => {
    for (const entry of records) {
      const plan = submittedPlanOf(entry !== undefined && entry !== null ? entry.event : undefined)
      if (plan === undefined || plan.callId === undefined || seen.has(plan.callId)) continue
      seen.add(plan.callId)
      plans.push(plan)
    }
  }
  const sessionAddress = { kind: 'session', sessionId }
  let first
  try {
    first = await remote.events({ address: sessionAddress }, signal)
  } catch (failure) {
    return { plans, error: failure, truncated: false }
  }
  if (first === undefined || first === null) return { plans, error: undefined, truncated: true }
  if (first.ok !== true) return { plans, error: first.error, truncated: false }
  const throughSeq = first.value !== undefined && first.value !== null ? first.value.cursor : undefined
  let page = {
    records: first.value !== undefined && first.value !== null ? first.value.records ?? [] : [],
    hasMore: first.value !== undefined && first.value !== null ? first.value.hasMore === true : false,
  }
  take(page.records)
  rows.push(page.records.length)
  let pages = 0
  while (page.hasMore && pages < PLAN_SCAN_PAGES && rows.reduce((sum, count) => sum + count, 0) < PLAN_SCAN_EVENTS) {
    const beforeSeq = page.records[0] !== undefined && page.records[0] !== null && page.records[0].event !== undefined ? page.records[0].event.seq : undefined
    if (beforeSeq === undefined) break
    pages += 1
    let next
    try {
      next = await remote.page({ address: sessionAddress, throughSeq, beforeSeq }, signal)
    } catch (failure) {
      return { plans, error: failure, truncated: true }
    }
    if (next === undefined || next === null) return { plans, error: undefined, truncated: true }
    if (next.ok !== true) return { plans, error: next.error, truncated: true }
    page = {
      records: next.value !== undefined && next.value !== null ? next.value.records ?? [] : [],
      hasMore: next.value !== undefined && next.value !== null ? next.value.hasMore === true : false,
    }
    if (page.records.length === 0) break
    take(page.records)
    rows.push(page.records.length)
  }
  const scanned = rows.reduce((sum, count) => sum + count, 0)
  return { plans, error: undefined, truncated: page.hasMore || scanned >= PLAN_SCAN_EVENTS }
}

// The plan a turn produced, if any: the per-turn link renders only on a hit.
function planOfTurn(plans, turn) {
  if (!Array.isArray(plans) || typeof turn !== 'number') return undefined
  return plans.find((entry) => entry !== null && entry !== undefined && entry.turn === turn)
}

function randomRequestId() {  if (typeof crypto !== 'undefined' && crypto !== null && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `ak-${Date.now()}-${Math.floor(Math.random() * 1e6)}`
}

function resolvedTimeZone() {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone
    return typeof zone === 'string' && zone !== '' ? zone : undefined
  } catch {
    return undefined
  }
}

// History pages backwards from the newest event, but a page is not ordered the
// same way across versions, so the list is sorted explicitly: newest turn first.
function plansNewestFirst(plans) {
  if (!Array.isArray(plans)) return []
  return [...plans].sort((left, right) => {
    const a = typeof left.turn === 'number' ? left.turn : -1
    const b = typeof right.turn === 'number' ? right.turn : -1
    if (a !== b) return b - a
    return String(right.callId).localeCompare(String(left.callId))
  })
}

// The turn a historical plan becomes when its comments are sent: plan mode is
// switched on with the comments as the command argument, so the model revises
// the plan and submits it for review again instead of starting the work.
function historyPromptText(labels, plan, feedback) {
  const intro = labels.historyIntro
    .replace('{turn}', String(plan.turn ?? ''))
    .replace('{title}', plan.title === undefined || plan.title === '' ? labels.title : plan.title)
  return `${intro}\n\n${feedback}`
}

// `/plan <text>` is the shipped way to activate plan mode and submit the text in
// one step, which is what makes the next turn a re-plan rather than execution.
function historyPromptLine(labels, plan, feedback) {
  return `/plan ${historyPromptText(labels, plan, feedback)}`
}

function historyPromptPayload(labels, sessionId, plan, feedback) {
  return {
    requestId: randomRequestId(),
    sessionId,
    mode: 'queue',
    content: [{ type: 'text', text: historyPromptText(labels, plan, feedback) }],
    clientTimeZone: resolvedTimeZone(),
  }
}

// -- Markdown subset (pure) ---------------------------------------------------

const FENCE = /^(\s*)(```+|~~~+)(.*)$/
const HEADING = /^(#{1,6})\s+(.*)$/
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/
const QUOTE = /^\s*>/
const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s+/
const TABLE_ROW = /^\s*\|/
const INLINE = /(!?\[[^\n]*?\]\([^)\s]+\)|`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g

/** Split the plan into Markdown blocks; `from`/`to` are 1-based source lines. */
function toBlocks(lines) {
  const blocks = []
  let index = 0
  while (index < lines.length) {
    const text = lines[index]
    if (text.trim() === '') {
      index += 1
      continue
    }
    const fence = FENCE.exec(text)
    if (fence !== null) {
      const open = index
      const lang = fence[3].trim().split(/\s+/)[0] === undefined ? '' : fence[3].trim().split(/\s+/)[0]
      index += 1
      while (index < lines.length && !/^\s*(```+|~~~+)\s*$/.test(lines[index])) index += 1
      const close = index < lines.length ? index : lines.length - 1
      blocks.push({ type: 'code', from: open + 1, to: close + 1, lang, bodyFrom: open + 2, body: lines.slice(open + 1, close) })
      index += 1
      continue
    }
    const heading = HEADING.exec(text)
    if (heading !== null) {
      blocks.push({ type: 'heading', from: index + 1, to: index + 1, level: heading[1].length })
      index += 1
      continue
    }
    if (RULE.test(text)) {
      blocks.push({ type: 'hr', from: index + 1, to: index + 1 })
      index += 1
      continue
    }
    if (QUOTE.test(text)) {
      const from = index
      while (index < lines.length && QUOTE.test(lines[index])) index += 1
      blocks.push({ type: 'quote', from: from + 1, to: index })
      continue
    }
    if (LIST_ITEM.test(text)) {
      const from = index
      while (index < lines.length && LIST_ITEM.test(lines[index])) index += 1
      blocks.push({ type: 'list', from: from + 1, to: index, ordered: /^\s*\d/.test(text) })
      continue
    }
    if (TABLE_ROW.test(text)) {
      const from = index
      while (index < lines.length && TABLE_ROW.test(lines[index])) index += 1
      blocks.push({ type: 'table', from: from + 1, to: index })
      continue
    }
    const from = index
    while (
      index < lines.length &&
      lines[index].trim() !== '' &&
      !FENCE.test(lines[index]) &&
      !HEADING.test(lines[index]) &&
      !RULE.test(lines[index]) &&
      !QUOTE.test(lines[index]) &&
      !LIST_ITEM.test(lines[index]) &&
      !TABLE_ROW.test(lines[index])
    ) {
      index += 1
    }
    if (index === from) index += 1
    blocks.push({ type: 'paragraph', from: from + 1, to: index })
  }
  return blocks
}

/** Split inline Markdown into runs that each remember where they start. */
function inlineRuns(text, base) {
  const runs = []
  let cursor = 0
  INLINE.lastIndex = 0
  let match
  while ((match = INLINE.exec(text)) !== null) {
    const at = match.index
    if (at > cursor) runs.push({ text: text.slice(cursor, at), start: base + cursor, style: 'plain' })
    const raw = match[0]
    if (raw.startsWith('`')) runs.push({ text: raw.slice(1, -1), start: base + at + 1, style: 'code' })
    else if (raw.startsWith('**')) runs.push({ text: raw.slice(2, -2), start: base + at + 2, style: 'strong' })
    else if (raw.startsWith('*')) runs.push({ text: raw.slice(1, -1), start: base + at + 1, style: 'em' })
    else {
      const link = /^!?\[([^\]]*)\]\(([^)\s]+)\)$/.exec(raw)
      const label = link === null ? raw : link[1]
      runs.push({ text: label, start: base + at + raw.indexOf('[') + 1, style: 'link', href: link === null ? undefined : link[2] })
    }
    cursor = at + raw.length
  }
  if (cursor < text.length) runs.push({ text: text.slice(cursor), start: base + cursor, style: 'plain' })
  return runs
}

/**
 * Cut one run into segments with the comment numbers covering them. Numbers are
 * positions in the ordered comment list, so a segment's ids are its badge text.
 */
function paintRun(text, absStart, ordered) {
  const segments = []
  for (let index = 0; index < text.length; index += 1) {
    const abs = absStart + index
    const ids = []
    for (let seek = 0; seek < ordered.length; seek += 1) {
      if (abs >= ordered[seek].absFrom && abs < ordered[seek].absTo) ids.push(seek + 1)
    }
    const key = ids.join(',')
    const last = segments.length === 0 ? undefined : segments[segments.length - 1]
    if (last !== undefined && last.key === key) last.text += text[index]
    else segments.push({ key, ids, text: text[index], abs })
  }
  return segments
}

/** Cells of one table row, trimmed, each carrying its offset inside the row. */
function tableCells(text) {
  const cells = []
  let index = text.trimStart().startsWith('|') ? text.indexOf('|') + 1 : 0
  for (;;) {
    const end = text.indexOf('|', index)
    const stop = end === -1 ? text.length : end
    let from = index
    let to = stop
    while (from < to && /\s/.test(text[from])) from += 1
    while (to > from && /\s/.test(text[to - 1])) to -= 1
    cells.push({ text: text.slice(from, to), base: from })
    if (end === -1) break
    index = end + 1
  }
  const last = cells[cells.length - 1]
  if (last !== undefined && last.text === '' && text.trimEnd().endsWith('|')) cells.pop()
  return cells
}

// -- Selection mapping (DOM) --------------------------------------------------

/** Absolute source offset of one end of a DOM range, or NaN. */
function absAt(node, offset, edge) {
  if (node === null || node === undefined) return NaN
  if (node.nodeType === 3) {
    const host = node.parentElement === null || node.parentElement === undefined ? null : node.parentElement.closest('[data-s]')
    if (host === null) return NaN
    return Number(host.getAttribute('data-s')) + offset
  }
  const children = node.childNodes
  if (children.length === 0) return NaN
  if (edge === 'start') {
    const from = Math.max(0, Math.min(offset, children.length - 1))
    for (let index = from; index >= 0; index -= 1) {
      const found = edgeAbs(children[index], 'start')
      if (Number.isFinite(found)) return found
    }
    return NaN
  }
  const to = Math.max(0, Math.min(offset, children.length)) - 1
  for (let index = to; index >= 0; index -= 1) {
    const found = edgeAbs(children[index], 'end')
    if (Number.isFinite(found)) return found
  }
  return NaN
}

function edgeAbs(node, edge) {
  if (node.nodeType === 3) return absAt(node, edge === 'start' ? 0 : node.textContent.length, edge)
  const walker = document.createTreeWalker(node, 4)
  let found = null
  let current = walker.nextNode()
  while (current !== null) {
    found = current
    if (edge === 'start') break
    current = walker.nextNode()
  }
  if (found === null) return NaN
  return absAt(found, edge === 'start' ? 0 : found.textContent.length, edge)
}

// -- Mermaid ------------------------------------------------------------------

let mermaidPromise
let mermaidSerial = 0

/** Load the host-served mermaid bundle once, on demand. */
function loadMermaid() {
  if (typeof window === 'undefined') return Promise.reject(new Error('no window'))
  const ready = () => window.mermaid !== undefined && typeof window.mermaid.render === 'function'
  if (ready()) return Promise.resolve(window.mermaid)
  if (mermaidPromise !== undefined) return mermaidPromise
  mermaidPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = MERMAID_URL
    script.async = true
    script.onload = () => {
      if (!ready()) {
        reject(new Error('bundle loaded without mermaid'))
        return
      }
      try {
        window.mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'default' })
      } catch {
        // An initialize failure must not stop the render attempt.
      }
      resolve(window.mermaid)
    }
    script.onerror = () => reject(new Error('bundle request failed'))
    document.head.appendChild(script)
    window.setTimeout(() => {
      if (!ready()) reject(new Error('bundle timeout'))
    }, MERMAID_TIMEOUT_MS)
  })
  mermaidPromise = mermaidPromise.catch((error) => {
    mermaidPromise = undefined
    throw error
  })
  return mermaidPromise
}

// -- Shared pieces ------------------------------------------------------------

/** Painted spans for one run of already-unwrapped text. */
function renderSegments(text, base, props) {
  const segments = paintRun(text, base, props.ordered)
  return segments.map((segment, index) => {
    const marked = segment.ids.length > 0
    const classes = ['dsh-ak-run']
    if (marked) classes.push('dsh-ak-run--marked')
    if (segment.ids.includes(props.hovered)) classes.push('dsh-ak-run--hover')
    if (segment.ids.includes(props.active)) classes.push('dsh-ak-run--active')
    return h(
      'span',
      {
        key: index,
        className: classes.join(' '),
        'data-s': segment.abs,
        onMouseEnter: marked ? () => props.onHover(segment.ids[0]) : undefined,
      },
      marked ? h('mark', { className: 'dsh-ak-mark', 'data-comments': segment.ids.join(' ') }, segment.text) : segment.text,
      marked ? h('sup', { className: 'dsh-ak-badge' }, segment.ids.join(',')) : null,
    )
  })
}

/** Inline Markdown of one source line, comment-painted. */
function InlineLine(props) {
  const runs = inlineRuns(props.text, props.base)
  return h(
    React.Fragment,
    null,
    ...runs.map((run, index) => {
      const children = renderSegments(run.text, run.start, props)
      if (run.style === 'code') return h('code', { key: index }, ...children)
      if (run.style === 'strong') return h('strong', { key: index }, ...children)
      if (run.style === 'em') return h('em', { key: index }, ...children)
      if (run.style === 'link') {
        return h('a', { key: index, href: run.href, target: '_blank', rel: 'noreferrer' }, ...children)
      }
      return h(React.Fragment, { key: index }, ...children)
    }),
  )
}

function MermaidDiagram(props) {
  const [attempt, setAttempt] = React.useState(0)
  const [state, setState] = React.useState({ status: 'loading' })
  const idRef = React.useRef(`dsh-ak-mermaid-${++mermaidSerial}`)

  React.useEffect(() => {
    let live = true
    setState({ status: 'loading' })
    loadMermaid()
      .then((mermaid) => mermaid.render(idRef.current, props.code))
      .then((result) => {
        if (!live) return
        const svg = result === null || result === undefined ? '' : String(result.svg)
        setState(svg === '' ? { status: 'failed', message: 'empty render' } : { status: 'ready', svg })
      })
      .catch((error) => {
        if (!live) return
        setState({ status: 'failed', message: String(error !== null && error !== undefined && error.message !== undefined ? error.message : error) })
      })
    return () => {
      live = false
    }
  }, [props.code, attempt])

  if (state.status === 'ready') {
    return h('div', { className: 'dsh-ak-diagram', 'data-dsh-ak': 'diagram', dangerouslySetInnerHTML: { __html: state.svg } })
  }
  return h(
    'div',
    { className: 'dsh-ak-diagram', 'data-dsh-ak': 'diagram' },
    h('pre', { className: 'dsh-ak-code' }, props.code),
    h('div', { className: 'dsh-ak-note' }, state.status === 'loading' ? props.t('mermaid.loading') : `${props.t('mermaid.failed')} ${state.message}`),
    state.status === 'failed'
      ? h('div', null, h('button', { type: 'button', className: 'dsh-ak-link', onClick: () => setAttempt(attempt + 1) }, props.t('mermaid.retry')))
      : null,
  )
}

/** One Markdown block, every rendered character carrying its source offset. */
function BlockView(props) {
  const { block, lines, starts, ordered, active, hovered, onHover, t } = props
  const shared = { ordered, active, hovered, onHover }
  const lineAt = (lineNumber) => (lines[lineNumber - 1] === undefined ? '' : lines[lineNumber - 1])
  const baseAt = (lineNumber) => starts[lineNumber - 1]

  if (block.type === 'hr') return h('hr', { className: 'dsh-ak-hr' })
  if (block.type === 'code') {
    if (block.lang === 'mermaid') return h(MermaidDiagram, { code: block.body.join('\n'), t })
    const rows = block.body.map((text, index) => {
      const lineNumber = block.bodyFrom + index
      return h('div', { key: index }, ...renderSegments(text, baseAt(lineNumber), shared))
    })
    return h('pre', { className: 'dsh-ak-code' }, ...rows)
  }
  if (block.type === 'heading') {
    return h(
      `h${Math.min(block.level, 4)}`,
      { className: `dsh-ak-h${Math.min(block.level, 4)}` },
      h(InlineLine, { text: lineAt(block.from).replace(HEADING, '$2'), base: baseAt(block.from) + block.level + 1, ...shared }),
    )
  }
  if (block.type === 'quote') {
    const rows = []
    for (let lineNumber = block.from; lineNumber <= block.to; lineNumber += 1) {
      const text = lineAt(lineNumber)
      const marker = /^\s*>\s?/.exec(text)
      const skip = marker === null ? 0 : marker[0].length
      rows.push(h('div', { key: lineNumber }, h(InlineLine, { text: text.slice(skip), base: baseAt(lineNumber) + skip, ...shared })))
    }
    return h('blockquote', { className: 'dsh-ak-quote' }, ...rows)
  }
  if (block.type === 'list') {
    const items = []
    for (let lineNumber = block.from; lineNumber <= block.to; lineNumber += 1) {
      const text = lineAt(lineNumber)
      const marker = LIST_ITEM.exec(text)
      const skip = marker === null ? 0 : marker[0].length
      items.push(
        h('li', { key: lineNumber }, h(InlineLine, { text: text.slice(skip), base: baseAt(lineNumber) + skip, ...shared })),
      )
    }
    return h(block.ordered ? 'ol' : 'ul', { className: 'dsh-ak-list' }, ...items)
  }
  if (block.type === 'table') {
    const rows = []
    for (let lineNumber = block.from; lineNumber <= block.to; lineNumber += 1) {
      const text = lineAt(lineNumber)
      if (/^\s*\|?[\s:|-]+\|?\s*$/.test(text)) continue
      const cells = tableCells(text)
      const isHeader = lineNumber === block.from
      const cellNode = (cell, index) => {
        const tag = isHeader ? 'th' : 'td'
        return h(tag, { key: index }, h(InlineLine, { text: cell.text, base: baseAt(lineNumber) + cell.base, ...shared }))
      }
      rows.push(h('tr', { key: lineNumber }, ...cells.map(cellNode)))
    }
    return h('table', { className: 'dsh-ak-table' }, ...rows)
  }
  const rows = []
  for (let lineNumber = block.from; lineNumber <= block.to; lineNumber += 1) {
    rows.push(h('div', { key: lineNumber, className: 'dsh-ak-p' }, h(InlineLine, { text: lineAt(lineNumber), base: baseAt(lineNumber), ...shared })))
  }
  return h(React.Fragment, null, ...rows)
}

// The shipped card opens `dsh-resource://plan-review/<sessionId>/<window>:<key>`;
// the key is what the pending question is filed under, so parse from the tail.
function planReviewKeyOf(address) {
  if (typeof address !== 'string' || !REVIEW_PATTERN.test(address)) return undefined
  const segments = address.split('/')
  const tail = segments[segments.length - 1]
  const colon = tail.lastIndexOf(':')
  const key = colon >= 0 ? tail.slice(colon + 1) : tail
  if (key === '') return undefined
  try {
    return decodeURIComponent(key)
  } catch {
    return key
  }
}

function planReviewSessionOf(address) {
  const match = /^dsh-resource:\/\/plan-review\/([^/?#]+)\//.exec(typeof address === 'string' ? address : '')
  if (match === null) return ''
  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

function headingOf(plan) {
  const heading = /^#\s+(\S[^\r\n]*)/m.exec(typeof plan === 'string' ? plan.trim() : '')
  return heading === null ? undefined : heading[1]
}


// -- Plugin body --------------------------------------------------------------

function apply(ctx, config) {
  reviewMode = preferenceOf(config)
  console.info('[antigravity-kit] client apply', {
    build: CLIENT_BUILD,
    planReviewOpen: reviewMode,
    slots: typeof ctx.slots,
    sidebarRight: typeof ctx.sidebarRight,
    sidebarRightTabs: typeof ctx.sidebarRightTabs,
  })
  // `bind` returns the translate function itself, and every language registers
  // through its own owned effect. A runtime without `register` still renders —
  // labels degrade to their keys instead of breaking the seat.
  const t = typeof ctx.locale?.bind === 'function' ? ctx.locale.bind(NS) : (key) => key
  if (typeof ctx.locale?.register === 'function') {
    ctx.effect(() => ctx.locale.register(NS, 'zh', ZH), `${STUDIO_ID}: zh dictionary`)
    ctx.effect(() => ctx.locale.register(NS, 'en', EN), `${STUDIO_ID}: en dictionary`)
  } else {
    console.warn('[antigravity-kit] locale.register is unavailable; labels fall back to keys')
  }
  console.info('[antigravity-kit] locale', { sample: t('studio.open'), api: Object.keys(ctx.locale ?? {}) })

  // A missing dictionary must degrade to the key, never break the seat — but it
  // must also be visible once, so a broken namespace is not mistaken for text.
  const warned = new Set()
  function safeText(translate, key) {
    try {
      const value = translate(key)
      if (typeof value === 'string' && value !== '') return value
    } catch (error) {
      console.warn('[antigravity-kit] locale lookup failed', key, error)
      return key
    }
    if (!warned.has(key)) {
      warned.add(key)
      console.warn('[antigravity-kit] missing locale text', key)
    }
    return key
  }

  function labels() {
    return {
      heading: t('studio.feedbackHeading'),
      quoteLabel: t('studio.quote'),
      noteLabel: t('studio.note'),
      lineLabel: (from, to) => t('studio.lineRange').replace('{range}', lineLabel(from, to)),
      approve: t('studio.approve'),
      decline: t('studio.requestChanges'),
      title: t('studio.title'),
      requestActivity: t('studio.requestActivity'),
      requestSequence: t('studio.requestSequence'),
      historyIntro: t('studio.historyIntro'),
    }
  }

  // The composer observer keeps the live pending question here so the workbench
  // can answer a request its own stored params cannot reach.
  const observed = new Map()

  function livePending(requestKey, reviewId) {
    const pending = observed.get(requestKey)
    if (pending === undefined || pending === null || typeof pending.answer !== 'function') return undefined
    if (pending.kind !== undefined && pending.kind !== 'plan-review') return undefined
    if (reviewId !== undefined && pending.review !== undefined && pending.review !== null && pending.review.id !== reviewId) return undefined
    return pending
  }

  function configOf(props) {
    const tab = typeof props.useTabInfo === 'function' ? props.useTabInfo() : undefined
    const params = tab !== undefined && tab !== null ? tab.tab.navigation.params : undefined
    if (params === undefined || params === null) return undefined
    if (params.planStudio !== undefined) return params.planStudio
    // The takeover address: markdown and title ride in the built-in's own params,
    // while the answerable object is looked up from the pending question by key.
    const review = params.planReview
    if (review === undefined) return undefined
    const address = tab.tab.navigation.address
    const requestKey = planReviewKeyOf(address)
    if (requestKey === undefined) return undefined
    return {
      sessionId: planReviewSessionOf(address),
      requestKey,
      reviewId: undefined,
      plan: typeof review.markdown === 'string' ? review.markdown : '',
      title: typeof review.title === 'string' && review.title !== '' ? review.title : t('studio.title'),
      approveLabel: '',
      declineLabel: '',
    }
  }

  // One scan per session, refreshed when a turn newer than anything known asks
  // for its plan: the list behind the history button and the per-turn link share it.
  const planCache = new Map()

  function remoteSession() {
    if (ctx.remote === undefined || ctx.remote === null) return undefined
    // The namespace getter throws when its inject entry is missing, so a
    // half-wired runtime degrades to "cannot read this session" instead of a throw.
    try {
      return ctx.remote.session
    } catch (failure) {
      console.warn('[antigravity-kit] remote.session unavailable', failure)
      return undefined
    }
  }

  function plansFor(sessionId, turn) {
    const remote = remoteSession()
    if (remote === undefined || typeof remote.events !== 'function') return Promise.resolve([])
    const cached = planCache.get(sessionId)
    if (cached !== undefined && cached.pending !== undefined) return cached.pending
    if (cached !== undefined && cached.status === 'ready') {
      const newest = cached.plans.reduce((newestTurn, entry) => (typeof entry.turn === 'number' && entry.turn > newestTurn ? entry.turn : newestTurn), -Infinity)
      if (typeof turn !== 'number' || turn <= newest) return Promise.resolve(cached.plans)
    }
    const pending = collectPlans(remote, sessionId, undefined).then((result) => {
      planCache.set(sessionId, { status: result.error === undefined ? 'ready' : 'failed', plans: result.plans, truncated: result.truncated })
      return result.plans
    }).catch((failure) => {
      planCache.delete(sessionId)
      console.warn('[antigravity-kit] plan history failed', failure)
      return []
    })
    planCache.set(sessionId, { status: 'loading', plans: cached === undefined ? [] : cached.plans, truncated: false, pending })
    return pending
  }


  function openStudio(sessionId, suffix, params) {
    const address = `dsh-resource://plan-studio/${encodeURIComponent(String(sessionId))}/${suffix}`
    ctx.sidebarRight.openResource(address, {
      kind: STUDIO_KIND,
      params: { planStudio: { ...params, address } },
    })
  }

  // -- Where a pending review opens -------------------------------------------

  // Set once at apply() from config/preference; the in-panel switch updates it.

  function preferenceOf(config) {
    const declared = typeof config === 'object' && config !== null ? config.planReviewOpen : undefined
    if (declared === 'builtin' || declared === 'workbench') return declared
    try {
      const stored = globalThis.localStorage === undefined || globalThis.localStorage === null ? undefined : globalThis.localStorage.getItem(PREFERENCE_KEY)
      if (stored === 'builtin' || stored === 'workbench') return stored
    } catch {
      // Storage can be unavailable; the default still stands.
    }
    return 'workbench'
  }

  function rememberPreference(value) {
    try {
      if (globalThis.localStorage !== undefined && globalThis.localStorage !== null) globalThis.localStorage.setItem(PREFERENCE_KEY, value)
    } catch {
      // A refused write only means the switch lasts for this page.
    }
  }

  function openReview(sessionId, review, requestKey) {
    if (reviewMode === 'builtin') {
      // The shipped preview tab stays the built-in one: we only hand it the
      // address and the plan it expects.
      ctx.sidebarRight.openResource(
        `dsh-resource://plan-review/${encodeURIComponent(String(sessionId))}/seat:${encodeURIComponent(String(requestKey))}`,
        { params: { planReview: { markdown: review.plan, title: headingOf(review.plan) ?? t('studio.title') } } },
      )
      return
    }
    openWorkbench(sessionId, review, requestKey)
  }

  // The card's own button always lands on the workbench: the auto-open
  // preference decides what opens by itself, never what an explicit click does.
  function openWorkbench(sessionId, review, requestKey) {
    openStudio(sessionId, encodeURIComponent(String(requestKey)), {
      sessionId: String(sessionId),
      requestKey,
      reviewId: review.id,
      plan: review.plan,
      question: review.question,
      title: headingOf(review.plan) ?? t('studio.title'),
      approveLabel: review.approve !== undefined ? review.approve.label : '',
      declineLabel: review.decline !== undefined ? review.decline.label : '',
    })
  }

  openers.review = openReview
  openers.workbench = openWorkbench

  const styleId = `${STUDIO_ID}/style`
  const style = document.createElement('style')
  style.id = styleId
  style.textContent = CSS
  document.head.appendChild(style)
  ctx.effect(() => () => {
    style.remove()
  })

  // -- Plan review workbench ------------------------------------------------

  // A panel that throws would otherwise leave a silent blank tab: show the
  // reason in place and log it, so a broken pane is never invisible.
  function guarded(Component, label) {
    if (typeof React.Component !== 'function') return Component
    class PanelBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { failure: undefined }
      }

      static getDerivedStateFromError(failure) {
        return { failure }
      }

      componentDidCatch(failure) {
        console.error(`[antigravity-kit] panel ${label} failed`, failure)
      }

      render() {
        if (this.state.failure !== undefined) {
          const reason = this.state.failure !== null && this.state.failure !== undefined && this.state.failure.message !== undefined
            ? String(this.state.failure.message)
            : String(this.state.failure)
          return h('div', { className: 'dsh-ak-empty', 'data-dsh-ak': 'panel-failed' }, `${safeText(t, 'studio.panelFailed')}: ${reason}`)
        }
        return this.props.children
      }
    }
    return (props) => h(PanelBoundary, null, h(Component, props))
  }

  const PinGlyph = (props) => h(
    'svg',
    {
      width: 14,
      height: 14,
      viewBox: '0 0 16 16',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.5,
      strokeLinecap: 'round',
      'aria-hidden': 'true',
    },
    h('circle', { cx: 10.5, cy: 5.5, r: 2.5, fill: props !== null && props !== undefined && props.pinned ? 'currentColor' : 'none' }),
    h('path', { d: 'M9.2 7.4 5 11.6' }),
    h('path', { d: 'M3.5 12.5 2.5 13.5' }),
  )

  const StudioPanel = (props) => {
    const config = configOf(props)
    const info = typeof props.useTabInfo === 'function' ? props.useTabInfo() : undefined
    const tab = info !== undefined && info !== null && typeof info.current === 'function' ? info.current() : undefined
    const [comments, setComments] = React.useState([])
    const [draft, setDraft] = React.useState(null)
    const [hovered, setHovered] = React.useState(0)
    const [active, setActive] = React.useState(0)
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const [sent, setSent] = React.useState(false)
    const [diagram, setDiagram] = React.useState(false)
    const [pinned, setPinned] = React.useState(() => {
      try {
        const store = globalThis.localStorage
        return pinnedOf(store === undefined || store === null ? undefined : store.getItem(COMMENTS_PIN_KEY))
      } catch {
        return false
      }
    })
    const [mode, setMode] = React.useState(reviewMode)
    const ids = React.useRef(1)
    const containerRef = React.useRef(null)
    React.useEffect(() => {
      console.info('[antigravity-kit] studio mounted', {
        mode: config === undefined ? 'none' : config.mode === 'history' ? 'history' : 'review',
        sessionId: config === undefined ? undefined : config.sessionId,
      })
    }, [])

    const rememberPinned = (value) => {
      setPinned(value)
      try {
        const store = globalThis.localStorage
        if (store !== undefined && store !== null) store.setItem(COMMENTS_PIN_KEY, value ? '1' : '0')
      } catch {
        // A refused write only means the choice lasts for this page.
      }
    }
    const floatRef = React.useRef(null)

    // History mode renders a plan that is already committed: same comment
    // machinery, but its comments leave as a new user turn instead of an answer.
    const historyMode = config !== undefined && config.mode === 'history'
    const sessionId = config === undefined || config.sessionId === undefined ? '' : String(config.sessionId)
    const [history, setHistory] = React.useState(undefined)
    const [picked, setPicked] = React.useState(() => {
      if (config === undefined || config.mode !== 'history' || config.callId === undefined) return undefined
      return String(config.callId)
    })
    const [historyAttempt, setHistoryAttempt] = React.useState(0)

    React.useEffect(() => {
      if (!historyMode || history !== undefined) return undefined
      const remote = ctx.remote !== undefined && ctx.remote !== null ? ctx.remote.session : undefined
      if (remote === undefined || typeof remote.events !== 'function') {
        setHistory({ status: 'failed', plans: [], truncated: false })
        return undefined
      }
      const controller = typeof AbortController === 'function' ? new AbortController() : undefined
      let live = true
      void collectPlans(remote, sessionId, controller === undefined ? undefined : controller.signal).then((result) => {
        if (!live) return
        if (result.error !== undefined) console.warn('[antigravity-kit] plan history failed', result.error)
        setHistory({
          status: result.error === undefined ? 'ready' : 'failed',
          plans: result.plans,
          truncated: result.truncated,
        })
      })
      return () => {
        live = false
        if (controller !== undefined) controller.abort()
      }
    }, [historyMode, historyAttempt, history === undefined, sessionId])

    const planRecord = historyMode && picked !== undefined && history !== undefined
      ? history.plans.find((entry) => entry.callId === picked)
      : undefined
    const plan = historyMode
      ? planRecord === undefined ? '' : planRecord.markdown
      : config !== undefined && config.plan !== undefined ? String(config.plan) : ''
    const lines = React.useMemo(() => planLines(plan), [plan])
    const starts = React.useMemo(() => lineStarts(lines), [lines])
    const ordered = React.useMemo(() => orderComments(lines, comments), [lines, comments])
    const editable = config !== undefined && plan !== '' && !sent && !busy

    // Closing is best-effort and graded: the tab this component renders, then the
    // active tab, then a loud skip — a pinned tab refusing must not break submit.
    const closeSelf = () => {
      const service = ctx.sidebarRight
      if (service === null || service === undefined) return
      const sessionId = config === undefined ? undefined : config.sessionId
      const address = config === undefined ? undefined : config.address
      // The committed layout is readable for any Session, so the tab this
      // component renders is found by kind or by the address it was opened
      // with - neither depends on which Session the sidebar shows right now.
      const own = sessionTabs(service, sessionId).filter((candidate) => {
        if (candidate === null || typeof candidate !== 'object') return false
        if (candidate.kind === STUDIO_KIND) return true
        return address !== undefined && tabAddressesOf(candidate).includes(address)
      })
      if (own.some((candidate) => closeTabIn(service, sessionId, candidate))) return
      const fromTab = tab !== undefined && tab !== null && tab.tab !== undefined && tab.tab !== null ? tab.tab.id : undefined
      if (typeof fromTab === 'string') {
        try {
          service.close(fromTab)
          return
        } catch (failure) {
          console.warn('[antigravity-kit] closeSelf by tab id failed', failure)
        }
      }
      console.warn('[antigravity-kit] closeSelf: no tab id, the workbench stays open', {
        sessionId,
        address,
        tabs: describeSidebarTabs(service, sessionId),
      })
    }

    React.useEffect(() => {
      const container = containerRef.current
      if (container === null) return undefined
      const onSelection = (event) => {
        // Keys typed into the comment box bubble up here; recomputing the plan
        // selection from them would fight the box the user is typing in.
        if (event !== undefined && insideNode(floatRef.current, event.target)) return
        const selection = window.getSelection()
        if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return
        const range = selection.getRangeAt(0)
        if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) return
        const first = absAt(range.startContainer, range.startOffset, 'start')
        const last = absAt(range.endContainer, range.endOffset, 'end')
        if (!Number.isFinite(first) || !Number.isFinite(last) || first === last) return
        const anchor = normalizeAnchor(lines, {
          start: pointOfOffset(starts, lines, Math.min(first, last)),
          end: pointOfOffset(starts, lines, Math.max(first, last)),
        })
        const rect = range.getBoundingClientRect()
        setDraft((previous) => (previous !== null && previous.mode === 'composer' ? previous : {
          mode: 'bubble',
          anchor,
          text: '',
          editingId: undefined,
          top: Math.max(24, Math.round(rect.bottom + 8)),
          left: Math.round(rect.left + rect.width / 2),
        }))
      }
      container.addEventListener('mouseup', onSelection)
      container.addEventListener('keyup', onSelection)
      return () => {
        container.removeEventListener('mouseup', onSelection)
        container.removeEventListener('keyup', onSelection)
      }
    }, [config !== undefined && config.requestKey, editable, lines, starts])

    React.useEffect(() => {
      if (draft === null) return undefined
      const onOutside = (event) => {
        if (insideNode(floatRef.current, event.target)) return
        setDraft(null)
      }
      document.addEventListener('mousedown', onOutside)
      window.addEventListener('scroll', onOutside, true)
      return () => {
        document.removeEventListener('mousedown', onOutside)
        window.removeEventListener('scroll', onOutside, true)
      }
    }, [draft === null])

    if (config === undefined) return h('div', { className: 'dsh-ak-empty' }, t('studio.expired'))

    const saveComment = () => {
      if (draft === null) return
      const note = draft.text.trim()
      if (note === '') return
      const { anchor, editingId } = draft
      setComments((previous) => {
        if (editingId === undefined) {
          return [...previous, { id: `c${ids.current++}`, start: anchor.start, end: anchor.end, note }]
        }
        return previous.map((comment) => (comment.id === editingId ? { ...comment, note } : comment))
      })
      const selection = window.getSelection()
      if (selection !== null && typeof selection.removeAllRanges === 'function') selection.removeAllRanges()
      setDraft(null)
    }

    const removeComment = (id) => setComments((previous) => previous.filter((comment) => comment.id !== id))

    const clearComments = () => {
      setComments([])
      setDraft(null)
      setHovered(0)
      setActive(0)
    }

    const startEdit = (comment) => {
      const number = ordered.findIndex((entry) => entry.id === comment.id)
      const element = containerRef.current === null || number < 0 ? null : containerRef.current.querySelector(`mark[data-comments~="${number + 1}"]`)
      const rect = element === null ? undefined : element.getBoundingClientRect()
      setDraft({
        mode: 'composer',
        anchor: { start: comment.start, end: comment.end },
        text: comment.note,
        editingId: comment.id,
        top: rect === undefined ? 24 : Math.round(rect.bottom + 6),
        left: rect === undefined ? 24 : Math.round(rect.left + rect.width / 2),
      })
    }

    const locate = (number) => {
      const container = containerRef.current
      if (container === null) return
      const element = container.querySelector(`mark[data-comments~="${number}"]`)
      if (element === null) return
      element.scrollIntoView({ block: 'center', behavior: 'smooth' })
      setActive(number)
      window.setTimeout(() => setActive(0), 900)
    }

    // Labels and the review id live on the pending question; the takeover address
    // cannot carry them, so read them there and fall back to the stored params.
    function approveLabelOf(pending) {
      if (typeof config.approveLabel === 'string' && config.approveLabel !== '') return config.approveLabel
      const approve = pending === undefined || pending === null || pending.review === undefined || pending.review === null ? undefined : pending.review.approve
      return approve === undefined ? '' : approve.label
    }

    function declineLabelOf(pending) {
      if (typeof config.declineLabel === 'string' && config.declineLabel !== '') return config.declineLabel
      const decline = pending === undefined || pending === null || pending.review === undefined || pending.review === null ? undefined : pending.review.decline
      return decline === undefined ? '' : decline.label
    }

    function reviewIdOf(pending) {
      const stored = config.reviewId
      if (stored !== undefined && stored !== null) return stored
      return pending === undefined || pending === null || pending.review === undefined || pending.review === null ? undefined : pending.review.id
    }

    async function answer(custom, decision) {
      setBusy(true)
      setError('')
      try {
        const pending = livePending(config.requestKey, undefined)
        if (pending === undefined) {
          setError(t('studio.stale'))
          return false
        }
        const id = reviewIdOf(pending)
        if (id === undefined) {
          setError(t('studio.stale'))
          return false
        }
        if (decision === 'approve') {
          const approve = approveLabelOf(pending)
          if (approve === '') {
            setError(t('studio.noFeedback'))
            return false
          }
          await pending.answer({ answers: [{ id, selected: [approve] }] })
        } else {
          const decline = declineLabelOf(pending)
          if (decline === '') {
            setError(t('studio.noFeedback'))
            return false
          }
          await pending.answer({ answers: [{ id, selected: [decline], custom }] })
        }
        setSent(true)
        closeSelf()
        return true
      } catch (failure) {
        setError(failure !== null && failure !== undefined && failure.message !== undefined ? String(failure.message) : String(failure))
        return false
      } finally {
        setBusy(false)
      }
    }

    // A historical plan has nothing left to answer: its comments open a new plan
    // round through `/plan`, which activates plan mode and submits the text, so
    // the model re-submits a plan for review instead of starting the work.
    async function sendHistory(text) {
      const remote = remoteSession()
      if (remote === undefined || typeof remote.prompt !== 'function') {
        setError(t('studio.historyUnavailable'))
        return false
      }
      setBusy(true)
      setError('')
      try {
        const subject = planRecord === undefined
          ? { turn: undefined, title: config.title }
          : { turn: planRecord.turn, title: planRecord.title }
        const line = historyPromptLine(labels(), subject, text)
        const commands = ctx.remote !== undefined && ctx.remote !== null ? ctx.remote.commands : undefined
        let result
        if (commands !== undefined && commands !== null && typeof commands.execute === 'function') {
          result = await commands.execute(sessionId, line, [])
          // An unmatched line is not an error: it falls back to the prompt path.
          if (result !== undefined && result !== null && result.ok === true && result.value === undefined) {
            console.info('[antigravity-kit] no /plan command, sending the comments as a message', { sessionId })
            result = await remote.prompt(historyPromptPayload(labels(), sessionId, subject, text), undefined)
          }
        } else {
          result = await remote.prompt(historyPromptPayload(labels(), sessionId, subject, text), undefined)
        }
        if (result !== undefined && result !== null && result.ok === false) {
          const reason = result.error !== undefined && result.error !== null && result.error.message !== undefined
            ? String(result.error.message)
            : t('studio.historyRejected')
          setError(reason)
          return false
        }
        setSent(true)
        closeSelf()
        return true
      } catch (failure) {
        setError(failure !== null && failure !== undefined && failure.message !== undefined ? String(failure.message) : String(failure))
        return false
      } finally {
        setBusy(false)
      }
    }

    async function submitComments() {
      const feedback = buildFeedbackMarkdown(comments, lines, labels())
      if (feedback === null) return
      if (historyMode) return void (await sendHistory(feedback))
      await answer(feedback, 'changes')
    }

    async function requestDiagram(kind) {
      const request = diagramRequest(labels(), kind, planRecord === undefined ? config.title : planRecord.title)
      if (historyMode) {
        setDiagram(false)
        await sendHistory(request)
        return
      }
      const pending = livePending(config.requestKey, undefined)
      if (declineLabelOf(pending) === '') {
        setError(t('studio.noFeedback'))
        return
      }
      setDiagram(false)
      await answer(request, 'changes')
    }

    const commentNodes = ordered.map((comment, index) =>
      h(
        'div',
        {
          key: comment.id,
          className: hovered === index + 1 ? 'dsh-ak-comment dsh-ak-comment--hover' : 'dsh-ak-comment',
          onMouseEnter: () => setHovered(index + 1),
          onMouseLeave: () => setHovered(0),
          onClick: () => locate(index + 1),
        },
        h(
          'div',
          { className: 'dsh-ak-comment-head' },
          h('span', { className: 'dsh-ak-comment-index' }, String(index + 1)),
          h('span', { className: 'dsh-ak-comment-lines' }, labels().lineLabel(comment.start.line, comment.end.line)),
        ),
        h('div', { className: 'dsh-ak-comment-quote' }, `「${quoteOf(lines, comment, 160)}」`),
        h('div', { className: 'dsh-ak-comment-note' }, comment.note),
        h(
          'div',
          { className: 'dsh-ak-comment-actions' },
          h('button', {
            type: 'button',
            className: 'dsh-ak-link',
            disabled: !editable,
            onClick: (event) => {
              event.stopPropagation()
              startEdit(comment)
            },
          }, t('studio.edit')),
          h('button', {
            type: 'button',
            className: 'dsh-ak-link',
            disabled: !editable,
            onClick: (event) => {
              event.stopPropagation()
              removeComment(comment.id)
            },
          }, t('studio.delete')),
        ),
      ),
    )

    const floatNode = draft === null ? null : h(
      'div',
      {
        ref: floatRef,
        className: 'dsh-ak-float',
        style: { top: `${draft.top}px`, left: `${draft.left}px` },
        'data-dsh-ak': draft.mode,
      },
      draft.mode === 'bubble'
        ? h('button', {
          type: 'button',
          className: 'dsh-ak-float-button',
          onClick: () => setDraft({ ...draft, mode: 'composer' }),
        }, t('studio.comment'))
        : h(
          'div',
          { className: 'dsh-ak-composer' },
          h('textarea', {
            className: 'dsh-ak-float-textarea',
            rows: 3,
            autoFocus: true,
            value: draft.text,
            placeholder: t('studio.commentPlaceholder'),
            onChange: (event) => setDraft({ ...draft, text: event.target.value }),
            onKeyDown: (event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                setDraft(null)
                return
              }
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                saveComment()
              }
            },
          }),
          h('div', { className: 'dsh-ak-float-hint' }, t('studio.saveHint')),
          h(
            'div',
            { className: 'dsh-ak-float-actions' },
            h('button', {
              type: 'button',
              className: 'dsh-ak-button dsh-ak-button--primary',
              disabled: draft.text.trim() === '',
              onClick: saveComment,
            }, t('studio.save')),
            h('button', { type: 'button', className: 'dsh-ak-button', onClick: () => setDraft(null) }, t('studio.cancel')),
          ),
        ),
    )

    const diagramPanel = diagram
      ? h(
        'div',
        { className: 'dsh-ak-panel', 'data-dsh-ak': 'diagram-panel' },
        h('div', { className: 'dsh-ak-panel-title' }, t('studio.diagramTitle')),
        h('button', { type: 'button', className: 'dsh-ak-button', disabled: busy, onClick: () => void requestDiagram('activity') }, t('studio.diagramActivity')),
        h('button', { type: 'button', className: 'dsh-ak-button', disabled: busy, onClick: () => void requestDiagram('sequence') }, t('studio.diagramSequence')),
        h('div', { className: 'dsh-ak-note' }, t('studio.diagramHint')),
        h('button', { type: 'button', className: 'dsh-ak-link', onClick: () => setDiagram(false) }, t('studio.cancel')),
      )
      : null

    const historyPanel = () => {
      const body = history === undefined
        ? h('div', { className: 'dsh-ak-empty' }, t('studio.historyLoading'))
        : history.status === 'failed'
          ? h('div', { className: 'dsh-ak-empty' }, t('studio.historyFailed'))
          : history.plans.length === 0
            ? h('div', { className: 'dsh-ak-empty' }, t('studio.historyEmpty'))
            : h(
              'div',
              { className: 'dsh-ak-rows' },
              ...plansNewestFirst(history.plans).map((entry) => h(
                'button',
                {
                  key: entry.callId,
                  type: 'button',
                  className: 'dsh-ak-row',
                  'data-dsh-ak': 'history-plan',
                  onClick: () => setPicked(entry.callId),
                },
                h('span', { className: 'dsh-ak-row-title' }, entry.title),
                h('span', { className: 'dsh-ak-row-meta' }, t('studio.historyTurn').replace('{turn}', String(entry.turn === undefined ? '' : entry.turn))),
              )),
            )
      const truncated = history !== undefined && history.truncated === true
        ? h('div', { className: 'dsh-ak-note' }, t('studio.historyTruncated').replace('{count}', String(PLAN_SCAN_EVENTS)))
        : null
      return h(
        'section',
        { className: 'dsh-ak-studio', 'data-dsh-ak': 'history' },
        h(
          'header',
          { className: 'dsh-ak-head' },
          h('h2', null, t('studio.historyTitle')),
          h('p', null, t('studio.historyPick')),
        ),
        h('div', { className: 'dsh-ak-workbench' }, h('div', { className: 'dsh-ak-plan' }, body, truncated)),
        h(
          'div',
          { className: 'dsh-ak-foot' },
          h(
            'div',
            { className: 'dsh-ak-foot-start' },
            h('button', {
              type: 'button',
              className: 'dsh-ak-button',
              disabled: history === undefined,
              onClick: () => {
                setHistory(undefined)
                setHistoryAttempt((attempt) => attempt + 1)
              },
            }, t('studio.historyRetry')),
          ),
        ),
        error === '' ? null : h('div', { className: 'dsh-ak-error' }, error),
      )
    }

    const renderMain = () => h(
      'section',
      { className: 'dsh-ak-studio', 'data-dsh-ak': 'studio' },
      h(
        'header',
        { className: 'dsh-ak-head' },
        h('h2', null, historyMode && planRecord !== undefined
          ? planRecord.title
          : config.title !== undefined && config.title !== '' ? config.title : t('studio.title')),
        h('p', null, t('studio.subtitle')),
        // The switch lives here so the choice is reachable without editing a file.
        h(
          'div',
          { className: 'dsh-ak-modetoggle', 'data-dsh-ak': 'open-mode' },
          h('span', null, t('studio.openMode')),
          ...[['workbench', 'studio.openModeWorkbench'], ['builtin', 'studio.openModeBuiltin']].map(([value, key]) =>
            h('button', {
              key: value,
              type: 'button',
              'data-on': mode === value ? '' : undefined,
              onClick: () => {
                setMode(value)
                reviewMode = value
                rememberPreference(value)
                applyReviewMode()
              },
            }, t(key))),
        ),
        historyMode
          ? h('button', {
            type: 'button',
            className: 'dsh-ak-link',
            'data-dsh-ak': 'history-back',
            onClick: () => {
              setPicked(undefined)
              setComments([])
              setDraft(null)
              setSent(false)
              setError('')
            },
          }, t('studio.historyBack'))
          : null,
      ),
      h(
        'div',
        { className: 'dsh-ak-workbench' },
        h(
          'div',
          { ref: containerRef, className: 'dsh-ak-plan', 'data-dsh-ak': 'plan' },
          h(
            'div',
            { className: 'dsh-ak-doc' },
            ...toBlocks(lines).map((block, index) =>
              h(BlockView, { key: index, block, lines, starts, ordered, active, hovered, t, onHover: setHovered }),
            ),
          ),
        ),
        h(
          'aside',
          { className: commentsAsideClass(pinned), 'data-dsh-ak': pinned ? 'comments-open' : 'comments-collapsed' },
          pinned
            ? [
              h(
                'div',
                { className: 'dsh-ak-comments-head', key: 'head' },
                h('span', null, `${t('studio.listTitle')} · ${ordered.length}`),
                h('button', {
                  type: 'button',
                  className: 'dsh-ak-pin',
                  'data-dsh-ak': 'unpin',
                  title: t('studio.unpin'),
                  'aria-label': t('studio.unpin'),
                  'aria-pressed': true,
                  onClick: () => rememberPinned(false),
                }, h(PinGlyph, { pinned: true })),
              ),
              ordered.length === 0
                ? h('div', { className: 'dsh-ak-empty', key: 'empty' }, t('studio.noComments'))
                : h('div', { className: 'dsh-ak-comments-body', key: 'body' }, ...commentNodes),
            ]
            : h(
              'button',
              {
                type: 'button',
                className: 'dsh-ak-rail',
                'data-dsh-ak': 'comments-rail',
                title: t('studio.pin'),
                'aria-label': t('studio.pin'),
                'aria-pressed': false,
                onClick: () => rememberPinned(true),
              },
              h(PinGlyph, null),
              h('span', { className: 'dsh-ak-rail-label' }, t('studio.commentsRail')),
              h('span', { className: 'dsh-ak-rail-count' }, String(ordered.length)),
            ),
        ),
      ),
      error === '' ? null : h('div', { className: 'dsh-ak-error' }, error),
      sent ? h('div', { className: 'dsh-ak-note' }, t('studio.sent')) : null,
      h(
        'div',
        { className: 'dsh-ak-foot' },
        h(
          'div',
          { className: 'dsh-ak-foot-start' },
          h('button', {
            type: 'button',
            className: 'dsh-ak-button',
            disabled: !editable || ordered.length === 0,
            onClick: clearComments,
            title: t('studio.clear'),
          }, t('studio.clear')),
          h(
            'div',
            { className: 'dsh-ak-foot-start' },
            h('button', {
              type: 'button',
              className: 'dsh-ak-button',
              disabled: !editable,
              onClick: () => setDiagram(!diagram),
              'data-dsh-ak': 'diagram-open',
            }, t('studio.diagram')),
            diagramPanel,
          ),
        ),
        h(
          'div',
          { className: 'dsh-ak-foot-end' },
          ordered.length === 0 || historyMode ? null : h('span', { className: 'dsh-ak-note' }, t('studio.approveBlocked')),
          h('button', {
            type: 'button',
            className: historyMode ? 'dsh-ak-button dsh-ak-button--primary' : 'dsh-ak-button',
            'data-dsh-ak': 'submit-comments',
            disabled: !editable || (historyMode && ordered.length === 0),
            onClick: () => void submitComments(),
          }, busy ? t('studio.sending') : historyMode ? t('studio.historySend') : t('studio.requestChanges')),
          historyMode ? null : h('button', {
            type: 'button',
            className: 'dsh-ak-button dsh-ak-button--primary',
            disabled: !editable || ordered.length > 0,
            onClick: () => void answer('', 'approve'),
          }, busy ? t('studio.sending') : t('studio.approve')),
        ),
      ),
      floatNode,
    )

    if (historyMode && planRecord === undefined) return historyPanel()
    try {
      return renderMain()
    } catch (failure) {
      console.error('[antigravity-kit] studio render failed', failure)
      const reason = failure !== null && failure !== undefined && failure.message !== undefined ? String(failure.message) : String(failure)
      return h('div', { className: 'dsh-ak-empty', 'data-dsh-ak': 'render-failed' }, `${safeText(t, 'studio.panelFailed')}: ${reason}`)
    }
  }

  const StudioTitle = (props) => {
    const tab = typeof props.useTabInfo === 'function' ? props.useTabInfo() : undefined
    const params = tab !== undefined && tab !== null ? tab.tab.navigation.params : undefined
    const studio = params !== undefined && params !== null && params.planStudio !== undefined ? params.planStudio.title : undefined
    const review = params !== undefined && params !== null && params.planReview !== undefined ? params.planReview.title : undefined
    const title = studio !== undefined ? studio : review
    return h('span', null, title !== undefined && title !== '' ? title : t('studio.title'))
  }

  const ReviewActions = (props) => {
    // The strip is the shipped card's own node: if this component throws, React
    // takes the whole strip down (including the card's own preview link), so the
    // render is wrapped and always yields something clickable.
    const ready = typeof props.openStudio === 'function'

    // In workbench mode the panel is the default place to read and comment on a
    // pending plan, so it opens by itself once per request. The button below
    // stays as the manual way back in after the panel is closed.
    React.useEffect(() => {
      if (!ready) return undefined
      const requestKey = String(props.requestKey === undefined ? '' : props.requestKey)
      const reviewId = props.review === undefined ? undefined : props.review.id
      if (reviewMode !== 'workbench') return undefined
      const timers = []
      let opened = false
      const retire = (delay) => {
        timers.push(setTimeout(() => {
          if (retireShippedPreview(ctx.sidebarRight, props.sessionId)) opened = true
          else if (delay >= 3000 && planReviewTabOf(ctx.sidebarRight, props.sessionId) !== undefined) {
            console.info('[antigravity-kit] sidebar tabs', describeSidebarTabs(ctx.sidebarRight, props.sessionId))
          }
        }, delay))
      }
      // The pending question arrives from the composer observer, which may
      // render after this card, so the first few frames are polled rather than
      // assumed; an answered review never opens anything.
      for (const delay of [0, 150, 400, 900]) {
        timers.push(setTimeout(() => {
          if (opened) return
          const pending = livePending(requestKey, reviewId) !== undefined
          if (!shouldAutoOpenReview(reviewMode, reviewId, requestKey, pending)) {
            if (delay === 900 && !pending) {
              console.info('[antigravity-kit] auto open skipped', { reviewId, requestKey, observed: observed.size })
            }
            return
          }
          opened = true
          try {
            props.openStudio(props.review, requestKey)
          } catch (failure) {
            console.warn('[antigravity-kit] auto open failed', failure)
          }
          for (const at of [120, 400, 900, 1800, 3000]) retire(at)
        }, delay))
      }
      return () => {
        for (const timer of timers) clearTimeout(timer)
      }
    }, [ready, props.requestKey])

    let label = 'Open'
    try {
      label = safeText(t, 'studio.open')
    } catch (failure) {
      console.error('[antigravity-kit] review actions label failed', failure)
    }
    const click = () => {
      if (!ready) return
      try {
        props.openStudio(props.review, props.requestKey)
      } catch (failure) {
        console.error('[antigravity-kit] review actions click failed', failure)
      }
    }
    try {
      return h(
        'button',
        {
          type: 'button',
          className: 'dsh-ak-seatbutton',
          'data-dsh-ak': 'open-studio',
          title: label,
          'aria-label': label,
          disabled: !ready,
          onClick: click,
        },
        h(
          'svg',
          {
            width: 14,
            height: 14,
            viewBox: '0 0 16 16',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.5,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': 'true',
          },
          h('path', { d: 'M13.5 8.5a2 2 0 0 1-2 2H8.5L5.5 12.5V10.5h-1a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2z' }),
        ),
        h('span', { className: 'dsh-ak-seatbutton-text' }, label),
      )
    } catch (failure) {
      console.error('[antigravity-kit] review actions render failed', failure)
      return h('button', { type: 'button', className: 'dsh-ak-seatbutton', onClick: click }, 'Open')
    }
  }
  // -- Walkthrough browser --------------------------------------------------

  async function readText(sessionId, path) {
    const attempts = [
      () => ctx.remote.workspaceFiles.read(sessionId, path, {}, undefined),
      () => ctx.remote.workspaceFiles.read(sessionId, path, {}),
      () => ctx.remote.workspaceFiles.read(sessionId, path),
    ]
    for (const attempt of attempts) {
      try {
        const text = textOfResult(await attempt())
        if (text !== undefined) return text
      } catch {
        // Try the next accepted call shape.
      }
    }
    return undefined
  }

  const WalkthroughPanel = (props) => {
    const tab = typeof props.useTabInfo === 'function' ? props.useTabInfo() : undefined
    const params = tab !== undefined && tab !== null ? tab.tab.navigation.params : undefined
    const config = params !== undefined && params !== null ? params.walkthrough : undefined
    const [state, setState] = React.useState({ status: 'loading', index: undefined })

    React.useEffect(() => {
      if (config === undefined) {
        setState({ status: 'empty', index: undefined })
        return
      }
      let cancelled = false
      const load = async () => {
        try {
          const text = await readText(config.sessionId, `${String(config.directory)}/index.json`)
          if (cancelled) return
          if (text === undefined) {
            setState({ status: 'empty', index: undefined })
            return
          }
          setState({ status: 'ready', index: JSON.parse(text) })
        } catch {
          if (!cancelled) setState({ status: 'failed', index: undefined })
        }
      }
      void load()
      return () => {
        cancelled = true
      }
    }, [config === undefined ? '' : String(config.sessionId)])

    if (state.status === 'loading') return h('div', { className: 'dsh-ak-empty' }, t('walkthrough.loading'))
    if (state.status === 'failed') return h('div', { className: 'dsh-ak-empty' }, t('walkthrough.failed'))
    const entries = state.index !== undefined && Array.isArray(state.index.entries) ? state.index.entries : []
    if (entries.length === 0) return h('div', { className: 'dsh-ak-empty' }, t('walkthrough.empty'))
    return h(
      'div',
      { className: 'dsh-ak-rows', 'data-dsh-ak': 'walkthrough' },
      ...entries.map((entry) =>
        h(
          'button',
          {
            key: String(entry.turn),
            type: 'button',
            className: 'dsh-ak-row',
            onClick: () => {
              try {
                ctx.sidebarRight.openResource(fileAddress(config.sessionId, entry.walkthrough))
              } catch {
                // Keep the list usable even when the sidebar refuses the address.
              }
            },
          },
          h('span', { className: 'dsh-ak-row-title' }, t('walkthrough.turnLabel').replace('{turn}', String(entry.turn))),
          h('span', { className: 'dsh-ak-row-meta' }, `${entry.files} ${t('walkthrough.files')}  +${entry.added} / -${entry.deleted}`),
          entry.prompt === '' ? null : h('span', { className: 'dsh-ak-row-meta' }, entry.prompt),
        ),
      ),
    )
  }

  const WalkthroughTitle = () => h('span', null, t('walkthrough.title'))

  const WalkthroughButton = (props) => {
    const ready = typeof props.openWalkthrough === 'function'
    return h(
      'button',
      {
        type: 'button',
        className: 'dsh-ak-button',
        'data-dsh-ak': 'open-walkthrough',
        disabled: !ready,
        onClick: () => {
          if (ready) props.openWalkthrough()
        },
      },
      safeText(t, 'walkthrough.open'),
    )
  }

  const HistoryButton = (props) => {
    const ready = typeof props.openHistory === 'function'
    return h(
      'button',
      {
        type: 'button',
        className: 'dsh-ak-button',
        'data-dsh-ak': 'open-history',
        disabled: !ready,
        onClick: () => {
          if (ready) props.openHistory()
        },
      },
      safeText(t, 'studio.historyOpen'),
    )
  }

  // Sits under every turn that produced a plan: the discoverable way in, because
  // the session header is off-screen whenever the sidebar is open wide.
  const PlanTurnLink = (props) => {
    const turn = typeof props.turn === 'number' ? props.turn : undefined
    const [plans, setPlans] = React.useState([])
    React.useEffect(() => {
      if (turn === undefined || typeof props.loadPlans !== 'function') return undefined
      let live = true
      void Promise.resolve(props.loadPlans(turn)).then((list) => {
        if (live && Array.isArray(list)) setPlans(list)
      })
      return () => {
        live = false
      }
    }, [turn, props.sessionId])
    const hit = planOfTurn(plans, turn)
    if (hit === undefined || typeof props.openPlan !== 'function') return null
    return h(
      'button',
      {
        type: 'button',
        className: 'dsh-ak-link',
        'data-dsh-ak': 'plan-turn',
        onClick: () => props.openPlan(hit.callId),
      },
      `${safeText(t, 'studio.historyTurn').replace('{turn}', String(turn))} · ${safeText(t, 'studio.historyOpen')}`,
    )
  }

  // -- Registrations --------------------------------------------------------

  // Documentation form is `ctx.slots.inject(seat, () => ctx.slots.register(...))`.
  // An extra ctx.effect wrapper is not part of the client contract and would
  // leave the seat silently unregistered, so every seat goes through here and a
  // failure is loud instead of invisible.
  const registered = []

  function seat(name, define, Component) {
    try {
      const definition = define()
      const dispose = ctx.slots.inject(name, () => ctx.slots.register(definition, Component))
      registered.push(`${name}#${definition.id ?? definition.key ?? ''}`)
      return dispose
    } catch (error) {
      console.error(`[antigravity-kit] seat ${name} failed`, error)
      return undefined
    }
  }

  function tabType(definition) {
    try {
      const dispose = ctx.sidebarRightTabs.register(definition)
      registered.push(`tab:${definition.kind}`)
      return dispose
    } catch (error) {
      console.error(`[antigravity-kit] tab type ${definition.kind} failed`, error)
      return undefined
    }
  }

  seat(
    'conversation.plan-review.actions',
    () => ({
      name: 'conversation.plan-review.actions',
      id: STUDIO_ID,
      locale: NS,
      inject: (sessionId) => ({
        sessionId,
        openStudio: (review, requestKey) => openWorkbench(sessionId, review, requestKey),
      }),
    }),
    ReviewActions,
  )

  seat(
    'conversation.session.header.actions',
    () => ({
      name: 'conversation.session.header.actions',
      id: WALKTHROUGH_ID,
      locale: NS,
      inject: (sessionId) => ({
        openWalkthrough: () => {
          const address = `dsh-resource://walkthrough/${encodeURIComponent(String(sessionId))}/index`
          ctx.sidebarRight.openResource(address, {
            kind: WALKTHROUGH_KIND,
            params: { walkthrough: { sessionId: String(sessionId), directory: '.dsh-walkthrough' } },
          })
        },
      }),
    }),
    WalkthroughButton,
  )

  // Historical plans: same workbench, opened by address instead of a pending review.
  seat(
    'conversation.session.header.actions',
    () => ({
      name: 'conversation.session.header.actions',
      id: HISTORY_ID,
      locale: NS,
      inject: (sessionId) => ({
        openHistory: () => openStudio(sessionId, 'history', {
          mode: 'history',
          sessionId: String(sessionId),
          title: t('studio.historyTitle'),
        }),
      }),
    }),
    HistoryButton,
  )

  // The entry that is actually in view: right under each turn that carried a plan.
  seat(
    'conversation.chat.turnTail',
    () => ({
      name: 'conversation.chat.turnTail',
      id: HISTORY_ID,
      locale: NS,
      inject: (sessionId) => ({
        sessionId: String(sessionId),
        loadPlans: (turn) => plansFor(String(sessionId), turn),
        openPlan: (callId) => openStudio(sessionId, `history/${encodeURIComponent(String(callId))}`, {
          mode: 'history',
          sessionId: String(sessionId),
          callId: String(callId),
          title: t('studio.historyTitle'),
        }),
      }),
    }),
    PlanTurnLink,
  )

  tabType({
    id: STUDIO_ID,
    kind: STUDIO_KIND,
    patterns: ['dsh-resource://plan-studio/**'],
    priority: 'builtin',
    canOpen: (address) => STUDIO_PATTERN.test(address),
    title: () => t('studio.title'),
  })
  tabType({
    id: WALKTHROUGH_ID,
    kind: WALKTHROUGH_KIND,
    patterns: ['dsh-resource://walkthrough/**'],
    priority: 'builtin',
    canOpen: (address) => WALKTHROUGH_PATTERN.test(address),
    title: () => t('walkthrough.title'),
  })

  // Where a pending review opens: the workbench takes over the shipped preview
  // address in `workbench` mode, and gives it back in `builtin` mode.
  applyReviewMode()

  // The takeover is registered on demand so the switch can undo it: with the
  // extension in place the shipped card's own preview resolves to this panel.
  // Declared at file scope (below) so apply() can register before this line runs.

  function applyReviewMode() {
    console.info('[antigravity-kit] review mode', reviewMode)
  }

  seat('sidebar.right.pane.tab', () => ({ name: 'sidebar.right.pane.tab', key: STUDIO_ID, locale: NS }), guarded(StudioPanel, 'studio'))
  seat('sidebar.right.pane.tab.title', () => ({ name: 'sidebar.right.pane.tab.title', key: STUDIO_ID }), StudioTitle)
  seat('sidebar.right.pane.tab', () => ({ name: 'sidebar.right.pane.tab', key: WALKTHROUGH_ID, locale: NS }), guarded(WalkthroughPanel, 'walkthrough'))
  seat('sidebar.right.pane.tab.title', () => ({ name: 'sidebar.right.pane.tab.title', key: WALKTHROUGH_ID }), WalkthroughTitle)

  // Non-claiming observer: keeps a copy of the live pending question for the
  // workbench, since the sidebar tab cannot reach the composer's own store.
  seat(
    'conversation.composer',
    () => ({
      name: 'conversation.composer',
      id: OBSERVER_ID,
      select: (owner) => {
        const pending = owner !== null && owner !== undefined ? owner.pendingInteraction : undefined
        if (pending !== undefined && pending !== null && typeof pending.answer === 'function') observed.set(pending.key, pending)
        return null
      },
    }),
    () => null,
  )

  console.info('[antigravity-kit] client ready', registered)
}

window.__ModuleLoader__.load({
  id: 'dsh-plan-workbench',
  factory(require) {
    React = require('react')
    h = React.createElement
    return {
      inject: ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs', 'sessions', 'remote', 'remote.commands', 'remote.session'],
      apply,
    }
  },
})

// Test seam: the pure helpers above are exercised by a Node harness.
globalThis.__dshAkInternals = {
  dictionaries: { en: EN, zh: ZH },
  planLines,
  lineStarts,
  pointOfOffset,
  offsetOfPoint,
  normalizeAnchor,
  orderComments,
  quoteOf,
  lineLabel,
  buildFeedbackMarkdown,
  insideNode,
  pinnedOf,
  commentsAsideClass,
  shouldAutoOpenReview,
  retireShippedPreview,
  planReviewTabOf,
  describeSidebarTabs,
  diagramRequest,
  submittedPlanOf,
  collectPlans,
  planOfTurn,
  plansNewestFirst,
  historyPromptLine,
  historyPromptText,
  historyPromptPayload,
  planReviewKeyOf,
  planReviewSessionOf,
  headingOf,
  openReviewFor: (sessionId, review, requestKey) => openers.review(sessionId, review, requestKey),
  openWorkbenchFor: (sessionId, review, requestKey) => openers.workbench(sessionId, review, requestKey),
  reviewPattern: REVIEW_PATTERN,
  toBlocks,
  inlineRuns,
  paintRun,
  tableCells,
}
