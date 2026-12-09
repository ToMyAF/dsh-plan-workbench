# dsh-plan-workbench

> DSH plugin · `dsh-plugin` · plan review with inline comments + git-hidden walkthrough baselines

给 DeepSeek Harness（DSH）补上两个能力，装进 Desktop 即可用：

1. **计划评审台（plan review workbench）**：审批计划时，侧边栏打开整份计划原文并按 markdown 渲染，选中任意片段即可就地批注——黄色高亮 + 序号角标，右侧按顺序列出意见；可一键清空全部意见，也可让模型补一张 mermaid 示意图（活动图默认 / 时序图）；提交评论或批准并实施后工作台自动关闭。
2. **修改基线记忆（walkthrough）**：每轮改动结束，在项目目录内写一份不入 git 的基线（walkthrough + 补丁 + 清单），并在会话头部提供浏览入口。
<img width="2195" height="975" alt="8b83d812279b1d0a3d0775a5a0b8326165b25831d794a1d620ab04d8295c55ef" src="https://github.com/user-attachments/assets/539780e2-8ce7-4f86-8348-4af5aee20ea1" />
<img width="1933" height="1361" alt="82a79663e100d3ebda4e4e0a8310dcc1bfb72a2b51ec5d21f4753f7caf0b77cf" src="https://github.com/user-attachments/assets/a7c7ff47-e5ec-470d-ab31-6d67d6ca56f3" />
<img width="2545" height="1380" alt="image" src="https://github.com/user-attachments/assets/026153fd-7101-474c-95e3-0ec7e7d377b6" />


## 安装

三种方式选一种（插件名 `dsh-plan-workbench`）：

**① 本地目录（开发时最常用）**

```text
plugin_manager { action: "install_bundle", target: "C:\\plugins\\dsh-plan-workbench" }   # 换成你的仓库目录
```

**② 已发布的 npm 包**

```text
plugin_manager { action: "install_bundle", target: "dsh-plan-workbench" }
```

**③ GitHub 仓库（clone 后用 ① 的本地路径安装）**

```powershell
git clone https://github.com/ToMyAF/dsh-plan-workbench.git
# 然后把上面 target 换成 clone 出来的目录
```

`application` 字段为 `applied` 才算生效；替换已安装的同名包需要重启 Desktop。
手工安装：插件页 → 添加插件 → 选目录。卸载：插件页停用该行即可，`.dsh-walkthrough/` 与 `info/exclude` 里的那一行不会自动删除，需要手工清。


## 工作原理

### 计划评审（内联批注）

不改动 DSH 任何内置包：

- `@deepseek-ai/dsh-plan-mode` 调 `exit_plan_mode` 时发一个问题，`intent = { kind: 'plan-review', approve }`；
- 自带卡片只给 Approve / Discuss；本插件在 `conversation.plan-review.actions` 插槽里加一个「评论计划」按钮，点它在右侧侧边栏打开可批注的工作台（内置的只读预览仍由 DSH 自己开，不自动再开一个）；
- 在原文上选中任意片段 → 浮出「评论」气泡 → 输入后 Enter 保存：片段变黄并带序号角标，右侧列表按文档顺序列出被评论的原文与意见，点条目跳回原文并闪一下；
- 右栏默认**折叠成一条竖条**（图钉 + 「评论」+ 条数），把宽度让给计划原文；点竖条右上角图钉展开、再点是收起，选择记在 `localStorage['dsh.antigravity.commentsPinned']`，下次打开沿用；
- 工具栏提供「清空评论」（一次丢掉全部意见，不可撤销）与「补充示意图」：后者按需让模型补一张 mermaid 图，默认活动图，可切时序图，指令里带上计划标题；
- 提交时按文档位置排序，合成一条 markdown（`1. 第 x–y 行` + `原文「…」` + `意见`），走 `answer({ selected: [declineLabel], custom })`；提交成功或「批准并实施」成功后，工作台自己那个 tab 立即关闭；
- 有评论时 Approve 禁用：`custom !== undefined` 会被内置实现判定为「继续规划」，此时点批准等于把评论当拒绝理由回传，语义会错；
- 待答对象（`PendingQuestion`）由 `conversation.composer` 插槽的 owner 观测取得：`select` 里把 `pendingInteraction` 存进 Map 并返回 `null`（不抢焦点、不接管输入栏），提交时按 `key` / `review.id` 匹配；

锚点模型 `{ start: { line, col }, end: { line, col } }`：`line` 是 `String(plan).split(/\r?\n/)` 的下标，`col` 是行内字符偏移。计划按原文逐行交给一个小 markdown 渲染器（标题、段落、列表、引用、表格、围栏代码、`**粗**`/`*斜*`/`` `码` ``/链接/图片），每个字面段都带 `data-s`（该段在原文中的绝对偏移），选中范围先经 DOM 换算回绝对偏移再落到行列，因此渲染了什么样式都不影响锚点。

mermaid 走宿主注册的静态路由（不打包进客户端、不塞进虚拟机）：`GET /antigravity-kit/mermaid.js` → `assets/mermaid.min.js`（11.17.2，随包 vendored），带 ETag/304/一年缓存；客户端首次需要画图时才注入这个 script，用官方 `mermaid.render()` 出 SVG，失败回退成代码块并可重试。

### 历史计划二次批注

已答复过的计划没有待答对象，但仍可在同一套工作台里按原文批注，并把批注**发成新的一轮计划审阅**。入口有两处，同一 tab 类型接住地址第三段 `history`：

- **每轮的「第 N 轮 · 历史计划」链接**（挂在 `conversation.chat.turnTail`，就在该轮回答下方）：只有这一轮真的提交过计划才出现，位置贴着内容，侧边栏开着也看得见；
- 会话头部「历史计划」按钮（`conversation.session.header.actions`），列出本会话全部已提交计划，列表**按轮次倒排**（最新的计划排最上面），跨页收集完成后在渲染前显式排序，不依赖事件页本身的顺序。

历史模式底部的主按钮是「提交评论，重新审阅计划」：批注会作为 `/plan <批注正文>` 提交，`/plan` 是随附插件提供的斜杠命令，会**同时**打开计划模式并把正文作为下一步的用户消息送出，因此新一轮先产出修订后的计划、用 `exit_plan_mode` 重新提交审阅，而不是直接开工。命令通道不可用时退回到普通会话消息（并打印一行日志），此时模型仍按批注正文里的要求修订计划。

评审卡片上的入口也在**卡片右上角**（`conversation.plan-review.actions` 就渲染在卡片顶部条右侧的 `previewActions` 里）：一个评论图标加「打开工作台」文字，和「查看全文」并排、彼此留出间距；按钮不会把卡片顶高。

### 打开方式：工作台，还是内置预览

「打开工作台」按钮默认打开**我们自己的工作台 tab**（地址 `dsh-resource://plan-studio/<sessionId>/<请求键>`），不去抢内置计划预览的地址——试过用更高优先级的 tab 类型接管 `dsh-resource://plan-review/**`，代价是卡片顶条与预览 tab 会一起坏掉，因此**不做接管**。

想退回 DSH 原生只读预览：点工作台头部「打开方式」一行里的「内置预览」，此后按钮改为把内置预览的地址交给内置 tab 类型（它会自己接住并渲染只读卡）。切换记在浏览器本地（`localStorage['antigravity-kit:planReviewOpen']`），插件行配置项同名 `planReviewOpen`（`'workbench'` | `'builtin'`，默认 `'workbench'`）。

地址分别是 `dsh-resource://plan-studio/<sessionId>/history` 与 `.../history/<callId>`。

不改宿主、不加协议：

- 读：`ctx.remote.session.events({address})` 取最近一页（返回 `{ok, value:{cursor, records, hasMore}}`），再 `page({address, throughSeq, beforeSeq})` 以第一页的 `cursor` 为固定切点、拿本页最早 `seq` 作 `beforeSeq` 逐页往回
- 按与内置计划 provider 相同的规则（`tool/call` + `name === 'exit_plan_mode'` + H1 标题）收集已提交计划，页数与事件数封顶在 40 页 / 4000 条，扫完整个会话就停；只有真的触到上限才标注「只扫描了最近的 N 条事件」；
- `remote.session` 是独立的注入项：`inject` 里写了 `remote` 并不能读 `.session`，缺 `'remote.session'` 时会抛 `cannot get property "remote.session" without inject`；
- 写：`ctx.remote.session.prompt({requestId, sessionId, mode:'queue', content:[{type:'text', text}], clientTimeZone})`——批注正文前加一句「以下是对第 N 轮计划《标题》的内联批注，请据此继续，不要重新提交整份计划」，避免把旧计划当成新需求重发；
- 历史模式复用全部批注机制（选中、气泡、黄色高亮、序号角标、右侧有序列表、清空、补充示意图），但**不显示「批准并实施」**（已答复过，没有可批准的待答对象），底部只有「提交评论，重新审阅计划」；提交成功同样自动关闭工作台；
- 内置的只读计划卡（每轮末尾那张）保持不变：它的 `usePlans` 属于内置座席的 `keyedHooks`，第三方插件拿不到，硬接会和内置 `PlanCards` 打架。

```mermaid
flowchart TD
  A([点会话头部 历史计划]) --> B[打开 history 工作台]
  B --> C[读会话事件 逐页往回]
  C --> D{找到 exit_plan_mode 且带 H1 标题}
  D -->|是| E[计划列表 轮次 + 标题]
  D -->|否 或 页数到顶| F[列表为空 或 标注只扫近 N 条]
  E --> G([选一个计划])
  G --> H[正文进工作台 可批注]
  H --> I{点提交评论}
  I -->|有批注| J[拼前言 + 编号批注正文]
  J --> K[remote.session.prompt 发新一轮]
  K -->|被接受| L[关闭工作台 会话里出现新一轮]
  K -->|失败| M[错误留在工作台 批注不丢]
  I -->|无批注| N[提交按钮禁用]
```

### 修改基线

宿主侧监听 `session/event`：本轮的用户要求（`user/message` 的 text 块）、本轮结论（最后一条
`assistant/message` 的 text 块，不含 reasoning）、用到的工具（`tool/call` 去重）边走边缓存，
轮到 `workspace/changes`（内置记录器在每轮结束时发出）时，用
`ctx.workspaceChanges.summary()` / `.diff()` 取本轮改动并落盘：

```
<项目>/.dsh-walkthrough/
  index.json          全部轮次的索引（客户端读这个）
  index.md            人读的总览
  turn-<n>/
    walkthrough.md    本轮要求、结论、改动清单、补丁位置
    manifest.json     结构化清单（schema/at/sessionId/cwd/snapshot/files/tools）
    changes.patch     本轮统一 diff
```

用 `node:fs` 直接落盘，不走文件工具，因此不会再触发一轮 `workspace/changes`，也不需要审批。

git 不可见：往 `<gitdir>/info/exclude` 追加 `/.dsh-walkthrough/`。这是 git 的本地忽略文件（不随仓库分发、不出现在 `git status` 里），**不写 `.gitignore`**。worktree（`.git` 是文件）会解析 `gitdir:` 后写进真实 git 目录。

## 配置

`cordis.patch.yml` 里的 `config`：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `directory` | `.dsh-walkthrough` | 基线目录，相对项目根 |
| `excludeFromGit` | `true` | 是否写入 `info/exclude` |
| `snapshots` | `false` | 额外保存改动后的文件快照 |
| `maxFiles` | `200` | 每轮最多记录文件数 |
| `maxPatchBytes` | `1048576` | 补丁最大字节数，超出截断 |
| `indexLimit` | `100` | 索引保留轮次数 |
| `includePrompts` | `true` | 是否记录本轮用户要求与结论 |

`assets/mermaid.min.js` 与 `assets/mermaid.LICENSE.txt` 随包分发，蓝色许可证（MIT）；升级 mermaid 只要替换这两个文件，路由按文件内容算 ETag。

客户端选项（`dsh.client` 侧，随插件行 `config` 传入，未在真机确认时按默认值工作）：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `planReviewOpen` | `workbench` | **自动打开**用哪种：`workbench` 打开本插件工作台，`builtin` 交给 DSH 内置只读预览；卡片上的「打开工作台」按钮不受它影响，永远开工作台 |

## 兼容矩阵

| 项 | 值 |
| --- | --- |
| 实测 DSH 版本 | `0.2.2-rc.5`（Desktop / web 客户端） |
| 客户端插件形态 | `dsh.client = { platform: 'web', immediately: true, inject: ['@deepseek-ai/dsh-client-ui-conversation'] }` |
| 依赖的随附插件契约 | `@deepseek-ai/dsh-plan-mode` 的 `exit_plan_mode` 与 `/plan` 命令、`conversation.plan-review.actions` 插槽、`sidebar.right.pane.tab`(.title)、`conversation.composer` 的 `select` 观测、`conversation.chat.turnTail`、会话头 `.actions`、`remote.session` / `remote.commands` / `remote.events`、`remote.workspaceFiles`、宿主的 `workspace/changes` 事件与服务、宿主 `webServer.register` |
| 版本不符时的降级 | 插槽不存在 → 该入口安静消失（其余照常）；`remote.events` 缺失 → 历史计划列表显示加载失败与重试；`webServer` 缺失 → 示意图路由不注册，mermaid 回退成代码块；`/plan` 命令缺失 → 批注退化为普通消息；`workspace/changes` 缺失 → 不写基线，会话不受影响 |

宿主侧只读一个事件流、只写项目目录内文件；不新增会话事件类型、不接管内置 tab、不改内置包。

## 发布（维护者）

```powershell
npm pack --dry-run                            # 看清单，assets/ 必须在
node test/pack.test.mjs                       # 打包契约：assets、exports、名字一致
npm publish --access public                   # 需要 npm 账号；本插件无运行时依赖
```

- npm `keywords` 已带 `dsh` / `dsh-plugin` / `dsh-plugins`，DSH 相关的 npm 搜索据此命中；
- GitHub 仓库 topics 设为 `dsh-plugin`、`dsh-plugins`、`deepseek-harness`、`dsh`、`plan-review`、`walkthrough`（Settings → Topics）。


## 验证

```powershell
npm test                          # 一次跑完下面五个
node test/comments.test.mjs      # 纯函数：行/偏移换算、markdown 分块与行内扫描、批注着色、反馈文档（41 条断言）
node test/client-load.test.mjs   # 客户端模块注册：loader id、inject 列表、8 个插槽、3 个 tab 类型、图标+文字按钮、工作台与内置预览两种打开方式、自动打开与清场、座席注册失败不影响、折叠/钉住换算、关自己 tab 的定位
node test/plan-history.test.mjs  # 历史计划：事件解析、跨页收集与去重、扫描上限、倒排序、每轮命中、新一轮正文 / `/plan` 命令行与 payload（48 条断言）
node test/walkthrough.test.mjs   # 宿主侧端到端：真实 git 仓库里写出基线，且 git status 保持干净、同一轮不重复
node test/router.test.mjs        # 宿主静态路由：反应式注入 webServer、GET/HEAD/405/401、ETag 与 304、bundle 体积
node test/pack.test.mjs          # 打包契约：tarball 含 assets / locale / LICENSE、exports 四入口都在、bundle patch 名与包名一致
```

改完 `client.js` 只要刷新页面（客户端插件热重载）；改 `index.js` 需要重启 DSH Desktop（宿主插件）。

### 排障：浏览器控制台里的自证日志

客户端激活时会打印两行，宿主注册路由时会打一行（`设置 → 日志`里可见）：

- `[antigravity-kit] client apply { build, slots, sidebarRight, sidebarRightTabs }` — 模块加载并进入 `apply`；`build` 是打包戳（当前 `ak19`），用来判断浏览器里跑的是不是最新代码；
- `[antigravity-kit] client ready [seat…#id, …]` — 已成功注册的座席清单；若某个座席注册抛错，会先打 `[antigravity-kit] seat <name> failed` 再继续注册其余座席；
- `[antigravity-kit] studio mounted { mode, sessionId }` — 工作台真正挂载了，`mode` 是 `review` 或 `history`；
- `[antigravity-kit] review mode workbench` — 当前打开方式（`workbench` 打开我们的工作台，`builtin` 把内置预览的地址交给内置 tab 类型）；
- `antigravity-kit: mermaid route registered at /antigravity-kit/mermaid.js` — 宿主路由到位；缺 `webServer` 服务时该行不会出现，图会回退成代码块。

工作台的 tab 体外面套了一层错误边界：面板渲染抛错时不会留白页，而是就地显示「工作台渲染失败: <原因>」并在控制台打出完整堆栈（`[antigravity-kit] panel studio failed`）。

按 Ctrl+Shift+I 打开控制台即可判断问题层次：没有 `client apply` 说明客户端模块没加载（看 DSH 自己的加载错误）；`build` 不是最新值说明浏览器缓存了旧 bundle（刷新页面）；有 `seat … failed` 说明该座席契约不成立；没有 `studio mounted` 说明地址没被 tab 类型接住；有 `missing locale text <key>` 说明绑定的命名空间没拿到字典。

## 已知边界

- 内置的 `workspace/changes` 摘要与 diff 只活在宿主进程内、会话寿命内；宿主重启后旧轮次仍可从落盘的 `turn-<n>/manifest.json` 与 `changes.patch` 读，但**不会**再经客户端 `workspaceChanges` 服务重算。
- 只有落在文件工具（`write`/`edit`/`delete` intent）与 git 工作树可见的改动会被记录；纯 shell 改写、`.git` 内改动、嵌套子仓库（gitlink）不在范围内。
- 基线写入失败（目录不可写等）只记录日志，绝不影响会话本身。
- 计划 markdown 渲染是「够用」档：支持标题、段落、无序/有序列表、引用、表格、围栏代码、粗体/斜体/行内代码/链接/图片；不支持的语法原样显示为文本，绝不丢字（每个字面段都能锚定）。
- mermaid 图由模型在回复里给出围栏块，工作台只负责渲染——「补充示意图」按钮做的是替用户发这条要求，不替模型画图。
- 清空评论不可撤销，也不写入任何持久化层。
- 插件行配置 `planReviewOpen` 是否随加载传入 `apply(ctx, config)` 未在真机确认；默认值 `workbench` 与面板开关保证不依赖它。
- 批注保存在客户端内存里，评审关闭即丢弃；同一个 requestKey 重新打开会从头开始。
- 历史计划的工作台扫会话事件最多 40 页 / 4000 条：超长会话里更早的计划仍可能不在列表里（此时会标注只扫了最近多少条），且不给子智能体提交的计划入口（地址语法支持，只是没有按钮）。历史模式也不回填旧批注——旧批注早已作为 `custom` 进入过会话，不再还原成锚点。

## 自检记录

### 2026-12-08：批注链路一次真实往返

在计划模式里对一份试机方案写了三条批注，提交后模型侧收到的内容与 UI 操作逐一对应：

| # | UI 显示行号 | 模型侧收到的引用 | 判定 |
| --- | --- | --- | --- |
| 1 | 3 | 「计划本身就是测试夹具」 | 选区落在行中段，引用按选区截取 |
| 2 | 7 | 「审卡片上出现「评论计划」按钮」 | 选区起于某字之后，忠实截取，非错位 |
| 3 | 27 | 「，如果我这边收到的内容……不再猜。」 | 跨行选区，从行首标点取到行尾 |

结论：行号、原文回引、跨行拼接、按文档顺序排列均成立；有批注时 Approve 被禁用（内置实现把 `custom !== undefined` 判为「继续规划」，此时点批准会把批注当拒绝理由传回去）。

同一轮真机生成的 `.dsh-walkthrough/turn-2/` 里 `manifest.json` 的 `prompt` / `summary` / `tools` 曾为空，原因是那次运行加载的是修复前的宿主代码（`turnContext` 读 `session.events`）。重启后 `turn-3/` 已复验：`prompt` 是用户原话、`summary` 是本轮结论、`tools` 去重后为 `exit_plan_mode / compress / pwsh / read / edit`，并且运行时自己注入的时间戳/时区前言会被剔掉。

### 2026-12-08 第二轮：四条交互增强

| # | 要求 | 落地 |
| --- | --- | --- |
| 1 | 清空所有评论的按钮 | 工具栏「清空评论」，一次丢弃全部意见 |
| 2 | 补充示意图按钮（默认活动图，可选时序图） | 「补充示意图」+ 活动图/时序图切换，替用户发出带计划标题的补图要求 |
| 3 | 提交/批准后关闭工作台 | 两条成功路径都调 `sidebarRight.close(tabId)`，失败只报错不关 |
| 4 | 计划原文 markdown 渲染 | 自写渲染器 + `data-s` 锚点，选中偏移经 DOM 换算仍是原文坐标 |

为 #2 顺带把 mermaid 真正接上：`assets/mermaid.min.js`（11.17.2）由宿主用 `ctx.webServer.register` 暴露在 `/antigravity-kit/mermaid.js`，客户端按需注入 script 后调 `mermaid.render()`。

本轮 `node test/comments.test.mjs` 41 条断言、`client-load` 与 `walkthrough` 全绿。**宿主侧改了 `index.js`（新增静态路由），必须重启 Desktop 才能验证 mermaid 渲染；其余客户端改动刷新页面即可。**

### 2026-12-08 第三轮：修「打开工作台」按钮消失（静默失败变成自证）

重启后出现的两个症状指向同一类问题——「不抛错、也不生效」：

| 症状 | 取证 | 结论 |
| --- | --- | --- |
| 评审卡片上的「打开工作台」按钮消失，插件仍显示已启用 | CSS 已核对无隐藏规则；profile 的 `dependencies` 与 `dsh.profile.bundles` 都在 | 客户端座席注册层失败 |
| `HEAD /antigravity-kit/mermaid.js` 返回 404（同端口 `GET /` 是 401，说明服务端整体有鉴权） | 我的 handler 若被调用必返 401/200，不可能 404 | 宿主路由没注册上 |

根因：客户端把每处座席注册包在 `ctx.effect(() => ctx.slots.inject(...))` 里，而客户端契约的写法是直接 `ctx.slots.inject(seat, () => ctx.slots.register(...))`；宿主用非反应式的 `ctx.get('webServer')`，服务在激活时尚未就绪就静默 `return`。

修法：座席统一走 `seat(name, define, Component)`（try/catch + `console.error('[antigravity-kit] seat … failed')`），tab 类型同理走 `tabType()`；宿主改为 `ctx.inject(['webServer'], (webCtx) => { … webCtx.webServer.register(…) })`，成功后写一条 info 日志；组件侧 `t()` 走 `safeText` 回退、`openStudio`/`openWalkthrough` 缺失时按钮置灰而非调用 undefined。

新增 `node test/router.test.mjs`（反应式注入、GET 200+ETag、304、HEAD 无 body、POST 405、不可信连接 401、bundle 体积），`client-load.test.mjs` 补了「`ctx.effect` 只用于 style、不包座席」「某座席注册抛错时打印并继续注册其余座席」两条断言。四个测试全绿。



### 2026-12-08 第四轮：`t is not a function`（locale 绑定写错）

按钮回来了，但卡片上显示的是字面 `studio.open`，控制台还报 `Uncaught TypeError: t is not a function at Object.title`，点「打开工作台」没有反应。

| 事实 | 证据 |
| --- | --- |
| `bind` 返回的是**函数本身** | asar 里 `ui-sidebar-browser` / `ui-sidebar-terminal` 都是 `const t = ctx.locale.bind(namespace)`，没有解构 |
| 字典要显式注册 | `ctx.effect(() => ctx.locale.register(namespace, { zh, en, … }), 'label')` |
| 我写错两处 | `const { t } = ctx.locale.bind(NS)` 解构出 `undefined`，且从未调用 `register` |

后果链：`safeText` 捕获异常回退到 key（所以按钮在、字是键名）；`openStudio → openResource → tabs.claim → title()` 抛错（所以 tab 根本建不起来）。

修法：`ctx.effect(() => ctx.locale.register(NS, DICTS), …)` + `const t = ctx.locale.bind(NS)`；`safeText` 仍回退到 key，但首次回退打 `missing locale text <key>`，不再让这类问题隐身。`client-load.test.mjs` 的桩改成真实形状（`bind` 返回函数、`register` 记录入参），并新增「按钮文案取到字典值而非键名」「两个 tab 类型的 `title()` 都不抛错」断言。

### 2026-12-08 第五轮：真机批注全通（内联 / 列表 / 表格 / 引用 / mermaid）

计划评审提交了 6 条内联批注作为验收样本，覆盖全部渲染形态：

| 批注位置 | 已证明 |
| --- | --- |
| 正文行内选区 | 行内选区锚点换算与回引正确 |
| 无序列表项 | 列表项可批注，行号正确 |
| 加粗与行内代码混排 | 标记不丢字、不串位 |
| 表格单元格（跨行合并为 `\| \| 2 \|`） | 表格行可批注，跨行按结束行归并 |
| 引用块内文字 | 引用块可批注 |
| 意见写「mermaid图正常」 | ```mermaid 流程图已渲染成图，不是代码块 |

批注沿「提交评论 → 回流为带编号与引文的正文」闭环，主目标 1 成立。

### 2026-12-08 第六轮：入口「图标 + 文字」，打开方式可切换（ak10）

真机反馈：图标认不出是「打开工作台」，且希望计划模式能自动进工作台。据此把入口做成「评论图标 + 打开工作台」一体按钮，并给出两种打开位置。

| 期望 | 实现 |
| --- | --- |
| 图标 + 文字，与「查看全文」保持间距 | `ReviewActions` 改 `inline-flex` 按钮（图标 14px + `span` 文案，`margin-inline:6px`） |
| 默认进工作台 | 按钮打开我们自己的 `plan-studio` tab（不接管内置预览地址） |
| 可切回内置预览，且立即生效 | 工作台头部「打开方式」两枚胶囊 → `localStorage['antigravity-kit:planReviewOpen']`；插件行配置 `planReviewOpen` 同义 |
| 切模式不改 tab 类型 | 两种模式共用同一套 tab 类型，切换只改按钮打开的地址 |
| 计划待审自动打开工作台 | 工作台模式下**待答**的评审卡片挂载即自动打开（先等待答对象出现，同一个请求只开一次，关掉后不反复弹） |
### 2026-12-09 第八轮：计划待审自动打开工作台（ak12）

需求：既然打开方式已经是「工作台」，计划一弹出就应自己出来，不要每次点按钮。

实现三点：

1. **自动打开**：评审卡片挂载后 120ms 打开工作台（`shouldAutoOpenReview`）。只在 `workbench` 模式生效；同一 `reviewId:requestKey` 只打开一次并记在模块作用域的 `Set` 里，所以关掉面板不会又被同一张卡片弹出来，刷新页面后重置。
2. **收掉内置预览 tab**：内置计划包对每个待审评审也会自动开一个只读预览，于是打开后调 `retireShippedPreview(ctx.sidebarRight, sessionId)` 关掉 contentId 以 `dsh-resource://plan-review/<本会话>/` 开头的那个 tab。只关这一种地址、只关本会话；`tabsIn`/`close` 缺失时静默跳过。
3. **跑两次**：内置预览 tab 的出现时机不受我们控制，所以退场动作在 120ms 与 900ms 各跑一次；用户自己另外开的文件 tab、历史 tab 一律不碰。

事实记录：真机上 `ctx.sidebarRight.close(tabId)` 存在且可关任意 tab（第六轮日志里`close` 已被用来关自己的重开面板），`tabsIn(sessionId)` 返回的 tab 带 `contentId`。若某版把内置预览的 contentId 改成别的形态，只是会留下一个多余 tab，控制台不报错；把 `retireShippedPreview` 的第二段定时器删掉即可回到「只自动打开、不清场」的行为。

测试：client-load 新增 10 条断言（工作台模式开一次、同请求不重复、不同请求再开、内置模式不开、只关计划预览地址、不关文件 tab、跨会话不越界、缺 API 不抛错）。五个套件全绿。
| 自动打开后不并排两个 tab | 打开后关掉内置预览 tab：按 `kind: 'plan'` 或 `dsh-resource://plan-review/…` 地址识别，用 `closeIn(sessionId, id)` 在本会话内关 |
| 清场认不出地址时 | 120/400/900/1800/3000ms 各重试一次，仍存活则打印 `[antigravity-kit] sidebar tabs` 说明字段形态 |
### 2026-12-09 第十轮：Ctrl+V 关掉批注框（ak14）

真机反馈：在批注框里按 Ctrl+V，输入框直接消失。

根因：批注框打开后挂了两个「点外面就关」的监听，其中 `window.addEventListener('scroll', close, true)` 用捕获阶段且**没有排除框内元素**。粘贴多行文本时 `textarea` 自身滚动，scroll 冒到 window 被捕获，于是 `setDraft(null)` 把输入框关了。同一条监听也会在计划区自动滚动时误关，只是平时不易察觉。

顺带修的隐患：计划容器上的 `keyup` 选词监听会把框内按键也算进去，若计划里还留着上一次的高亮选区，输入过程会重算选区。

改法：`insideNode(ancestor, node)` 沿 `parentNode` 上溯判断归属（对 `null`/环安全，最多 64 层），`mousedown` 与 `scroll` 两个监听统一先问它；`onSelection` 开头也加同一道判断。框外滚动仍然关闭，Enter 保存 / Shift+Enter 换行 / Esc 取消不变。

教训：**捕获阶段的全局 scroll 监听必须排除自己人**——粘贴、自动伸缩、内部滚动都会触发它，而`scroll` 的 `target` 正是判断归属的唯一依据。

测试：新增 5 条 `insideNode` 断言（自身、两层嵌套、无关节点、null、缺 ancestor）。五个套件全绿，build `ak14`。
### 2026-12-09 第九轮：清场没命中（ak13）

真机反馈：工作台 tab 自动打开了，但内置计划评审 tab 也还在，两个并排。说明自动打开生效、清场没命中。

判断依据：asar 里 `tabsIn(sessionId)` 返回的是布局记录 `Object.values(layout.tabs)`，而布局记录既有 `seedRecord` 形态的 `{id, kind, title, contentId}`，资源 tab 的地址也可能落在 `address` 或 `navigation.address`（`useTabInfo` 同时给这两处）。上一版只认 `contentId`，字段名一错就 `continue` 到底。

改法：

1. `tabAddressesOf(tab)` 依次收集 `contentId`/`address`/`navigation.address`/`tab.address`，任一命中 `dsh-resource://plan-review/<本会话>/` 即认定是内置预览；
2. 清场改在 120/400/900/1800/3000ms 五次重试，关掉一次就停；
3. 最后一轮仍存活时打印 `[antigravity-kit] sidebar tabs`，内容是每个 tab 的 `{id, kind, addresses}`——字段名再变，这行也能把真实形态报出来；
4. 仍然只关地址命中该前缀的 tab、只在本会话内，工作台 tab 与文件 tab 一律不动。

测试新增 8 条：认 `address`、认 `navigation.address`、认嵌套 `tab.address`、不误伤 `plan-studio` 与文件 tab、无预览 tab 时一个都不关、诊断输出的字段形态。五个套件全绿。

已知边界：若该版本把内置预览 tab 的地址放在了上面四处之外，清场仍会失败——此时控制台会有 `[antigravity-kit] sidebar tabs` 那行，把它贴回来即可当场补字段；自动打开与批注不受影响。

本轮修掉两个 TDZ 崩溃（`reviewMode`/`reviewDisposers` 在 `apply` 内后置声明，被首行与环境函数提前访问），并发现在同一段里 locale 字典键缺四枚——两者都由 `node test/client-load.test.mjs` 与键覆盖断言兜住。五个测试全绿（comments 41、client-load、plan-history 39、walkthrough、router）。


### 2026-12-09 第十一轮：评论列表默认折叠 + 右上角图钉（ak15）

要求：评论多了会把计划原文挤窄，右栏默认收起；收起后仍要能一眼看到条数，并随时钉住展开。

改法：

1. 右栏两种形态共用一个 `aside`：`pinned` 时是原来的列表面板（标题行右侧多一个图钉按钮，`aria-pressed=true`）；未钉住时收成 36px 竖条，图标 + 竖排「评论」+ 条数角标，整条就是一个按钮（`data-dsh-ak=comments-rail`）。
2. 选择持久化在 `localStorage['dsh.antigravity.commentsPinned']`（`'1'`/`'0'`，读写都包 try/catch，写入被拒只影响本次），解析走纯函数 `pinnedOf`：只有 `'1'` 才算钉住，缺失或无法识别一律当折叠——默认值不依赖任何外部注入。
3. 折叠态只少显示，不少逻辑：批注、跳转、清空、示意图全部照旧可用，条数随 `ordered.length` 实时更新。

测试：`commentsAsideClass`（两种类名）与 `pinnedOf`（`'1'`/`'0'`/`undefined`/垃圾值）共 6 条断言，外加两条「展开时有 unpin 控件、折叠时有 rail」的标记断言；五个套件全绿（comments 41、client-load、plan-history 39、walkthrough、router），build `ak15`。

未验证：文档没有写明客户端插件能否收到插件行 `config`，`planReviewOpen` 是否真的随加载传入 `apply(ctx, config)` 未在真机确认；默认值 `workbench` 使行为不依赖它，面板开关是等效入口。
### 2026-12-09 第十六轮：「打开工作台」按钮不再被打开方式偏好吞掉（ak19）

现象：`planReviewOpen` 设成 `builtin` 后，点计划卡片上的「打开工作台」没有跳到工作台。

原因：按钮的 `openStudio` prop 被接到 `openReview()`，而 `openReview` 先看偏好——`builtin` 分支直接开内置预览 tab 并 return，于是手动点击也走了自动打开那条路（内置 tab 常已存在，看起来像没反应）。

改动：抽出 `openWorkbench()`（无条件开工作台），`openReview()` 只留给自动打开；UI 的 `openStudio` prop 改指 `openWorkbench`，且点击不改偏好。打包戳 `ak19`。

测试：`client-load` 在 `builtin` 偏好下断言按钮产出 `dsh-resource://plan-studio/...`，并用 `openReviewFor`/`openWorkbenchFor` 两个测试缝隙分别断言自动打开仍是 `dsh-resource://plan-review/...`、工作台 opener 忽略偏好。

### 2026-12-09 第十四轮：loader id 跟随包名，修复改名后客户端静默失效（ak18）

包名从 `@local/dsh-antigravity-kit` 改为 `dsh-plan-workbench` 后，宿主照常加载（`HEAD /antigravity-kit/mermaid.js` 返回 401 而不是 404），但客户端五处 slot 全部消失：`client.js` 里 `window.__ModuleLoader__.load({ id })` 仍用旧包名，与 `package.json` 的 name 不一致，工厂函数因此不被调用。对照证据是 profile 里唯一同形态的 `@hyzyn/dsh-codegraph`，它的 loader id 与包名完全相同。

改动：loader id 改为 `dsh-plan-workbench`，四个 seat id 统一改成 `dsh-plan-workbench/studio|history|walkthrough|observer`，打包戳升到 `ak18`；行为逻辑一行未动。三个套件的 id 断言同步。

**结论：客户端模块 id 必须等于包名，改名时 `package.json`、`cordis.patch.yml`、client loader id 三处要一起改。**

### 2026-12-09 第十三轮：历史倒排 + 「新一轮」应重新审阅计划（ak17）

两处顺序与语义修正：

1. **历史列表按轮次倒排**：分页收集按事件页走，页内顺序并不保证新在前，于是新增纯函数 `plansNewestFirst` 显式 `sort`（轮次降序、同轮按 callId 反序、没有轮次的排最后），渲染前统一走它。
2. **「提交评论并开启新一轮」不再是普通消息**：以前把批注作为普通用户消息送出，模型拿到批注就开始动手。现在改走 `ctx.remote.commands.execute(sessionId, '/plan <批注>', [])`——`/plan` 由随附的 plan-mode 插件提供，一次调用同时激活计划模式并把正文作为下一步骤的用户消息提交，所以新一轮会先产出修订计划、用 `exit_plan_mode` 重新提交审阅。命令通道缺失或没有匹配到命令时退回 `remote.session.prompt`，并打印 `no /plan command ...`；按钮文案改为「提交评论，重新审阅计划」，正文模板也改成「请据此修订计划……在我批准前不要开始实施」。

测试：`plansNewestFirst`（降序、同轮、缺轮次、空表）与 `historyPromptLine`（以 `/plan ` 开头、带轮次与标题、正文逐字保留、保持多行）共 9 条断言；inject 列表期望同步加上 `remote.commands`；五个套件全绿（comments 41、client-load、plan-history 48、walkthrough、router），build `ak17`。

真机复验点：打开「历史计划」时最新的计划应在最上面；在历史计划上提交批注后，会话应进入计划模式并等到新的计划审阅卡片，而不是直接开始改代码。

### 2026-12-09 第十二轮：工作台关不掉、内置预览照样开、一次开三个（ak16）

真机控制台（`client.js:1379`）：

```text
[antigravity-kit] studio mounted × 3
[antigravity-kit] closeSelf: no tab id, the workbench stays open
```

三条现象连起来指向三处独立缺陷：

1. **`closeSelf` 取不到 tab id**：上一版读的是 `tab.tab.id` 与 `activeTabId`，两者在真机都为空。公开 API 里真正稳妥的是 `tabsIn(sessionId)`（返回该会话提交后的布局记录）配 `closeIn(sessionId, tabId)`——asar 里终端面板就是这么关自己那一格的。现在按「自己的 kind / 打开时的地址」在布局里找本 tab，找不到才退回当前 tab 标识，并打印可以看到的 tab 清单。
2. **内置预览没关掉**：`retireShippedPreview` 只认地址前缀，而布局记录里那个 tab 的地址字段可能落在别处；同时它用的是 `close(id)`——`close` 隐式作用在**当前挂载**会话上，跨会话就落空。改为按 `kind: 'plan'`（内置 tab 类型注册时的 kind）或地址前缀识别，并用 `closeIn(sessionId, id)` 显式指定会话；一次把命中的全部关掉。
3. **一次开了三个工作台**：`shouldAutoOpenReview` 只判了模式和去重键，没判「这个计划是不是还在待答」。会话里历史计划卡片同样会挂载这个座席，于是每张历史卡片都替自己开了一个 tab。现在先轮询待答对象（0/150/400/900ms，因为它由输入栏观察者在卡片之后渲染），确认仍在待答才打开；已答复的计划一个都不开。

测试：`shouldAutoOpenReview` 增加「非待答不开」与「待答才开」两条，清场新增「按 kind 认出并 `closeIn` 指定会话」一条；五个套件全绿（comments 41、client-load、plan-history 39、walkthrough、router），build `ak16`。

真机复验点：提交评论后工作台应自己关掉；待答时右栏只应有一个 tab（我们的工作台）；重开历史计划不应再自己弹 tab。

### 2026-12-09 第七轮：接管方案回退（卡片顶条整条消失）

真机现象：升级到 `ak10` 后，计划待审卡片的顶条**整条为空**——我们的按钮和内置「查看全文」一起不见，点按钮也没有弹窗。控制台三行自证都正常：

```text
[antigravity-kit] client apply ...
[antigravity-kit] review mode workbench (3 registrations)
[antigravity-kit] client ready Array(14)
```

即座席注册全部成功，坏在渲染/接管层。据此做两件事：

1. **回退接管**：不再注册 `kind:'plan'`、`priority:'extension'` 的类型去抢 `dsh-resource://plan-review/**`。按钮改回打开我们自己的 `plan-studio` 地址；「内置预览」模式只把内置地址交给内置类型，不参与抢占。
2. **卡片按钮改为「出错也不消失」**：`ReviewActions` 的标签、点击、渲染各自包一层 `try/catch`，失败时打印 `[antigravity-kit] review actions ... failed` 并回退成一个纯文字按钮——这样即使某版运行时的 DOM/React 约定变了，顶条也不会整条消失。

教训：**不要用更高优先级去接管宿主自己的 tab 地址**；同一地址上的两个类型会互相影响，而卡片顶条这类宿主节点一旦被你注册的座席拖垮，用户看到的是功能凭空消失，不是报错。

五个测试全绿（comments 41、client-load、plan-history 39、walkthrough、router），build 到 `ak11`。

四条增强的实现与期望（代码位置：`client.js` 工作台组件）：

| 期望 | 实现 |
| --- | --- |
| 清空所有评论 → 高亮、角标、列表一起消失 | `clearComments` 置空数组并清 `draft`/`hovered`/`active`；无评论时按钮禁用 |
| 有评论时不能直接批准 | 「批准并实施」按钮 `disabled = !editable \|\| ordered.length > 0`，并在同排给出 `studio.approveBlocked` 提示 |
| 提交评论后关闭工作台 | `answer()` 成功后 `closeSelf()`：在 `tabsIn(sessionId)` 里按自己的 kind/地址找本 tab 并用 `closeIn` 关，找不到才退回当前 tab 标识 |
| 批准并实施后关闭工作台 | 同上，批准分支也走同一个 `closeSelf()` |

改动前后的执行路径对照（现状的三处静默出口 vs 收尾后的兜底）：

```mermaid
flowchart TD
  subgraph S[现状：四条路径无兜底]
    A1([用户打开工作台]) --> A2[评论状态存在组件内]
    A2 --> A3{点清空评论}
    A3 -->|清空数组| A4[重算段偏移并重绘]
    A3 -->|切 tab 后组件重建| A5[之前的高亮残留]
    A6[点提交评论] --> A7[answer 回流给模型]
    A7 --> A8[取当前 tab 标识]
    A8 -->|标识为空| A9[工作台不关闭]
    A10[点批准并实施] --> A11{禁用只看按钮就绪}
    A11 -->|就绪| A12[批准直接发出]
    A11 -->|有评论| A13[同样可点，无提示]
  end
  subgraph T[收尾后：各路径有兜底]
    B1([用户打开工作台]) --> B2[评论按 tab 隔离存放]
    B2 --> B3{点清空评论}
    B3 -->|按 tab 置空并重算| B4[高亮角标列表一起清]
    B3 -->|切回原 tab| B5[各 tab 互不串味]
    B6[点提交评论] --> B7[answer 回流给模型]
    B7 --> B8{拿到 tab 标识?}
    B8 -->|有| B9[关闭该 tab]
    B8 -->|无| B10[退化为关闭活动 tab]
    B11[点批准并实施] --> B12{有未提交评论?}
    B12 -->|有| B13[禁用并说明原因]
    B12 -->|无| B14[发出批准并关闭]
  end
```


