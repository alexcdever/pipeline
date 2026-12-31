# 评估口径

这一份定义「怎么量这个技能自己」：数据落在哪、指标叫什么、什么叫异常、什么要上报。它只管口径——什么时候扫、谁扫、扫完干什么，契约（`SKILL.md`）说了算；与契约冲突时以契约为准。

**现在两半都有了**：数据只写本机、只给本机看；上报是「生成草稿加一条预填链接，人类开发者确认后才发」，`tools/issue.js` 只做前一半——它**不联网、不提交**。

## 数据落在哪

v2.0 起，pipeline 的运行状态以**本地 Git 仓库**为隔离单位，全部落在公共 git 目录：

```
<git-common-dir>/pipeline/          （git rev-parse --git-common-dir）
  queue.md                            任务队列
  test-receipt.json                   全量验证回执（tools/test_receipt.js run 写）
  main-full.json                      周期全量状态（上次全量 / 失败）
  runs/<时间>-<id>.json               一个任务一个文件，不追加
  reports/<时间>.md                   待人类开发者审阅的草稿
  issues/<时间>-<n>.md                待人类开发者确认后发的 issue 草稿
  issues.json                         已生成草稿的指纹记账
  baseline.json                       由 runs/ 滚动算出的中位数
  cache/structure-tools/              结构判据三工具缓存
```

- **同一个本地仓库的所有 worktree 共用一个 `pipeline/`**；不同 clone、不同仓库互相隔离；「任务间并行」互不写同一个文件（runs 一任务一文件、报告带时间戳、队列只由主代理写）。
- **不读用户根目录、XDG、LOCALAPPDATA**。落点解析只走 `tools/paths.js`（`git rev-parse --git-common-dir`），别处不自己拼路径；不是 git 仓库或不可写时明确报错（退出 2），不回退到用户目录。
- 任务寿命内的协作文件（`task.md`、`progress.md`、`executor.md`、`reviewer.md`）仍在 `<worktree>/.pipeline/`；原始日志与体检详细分解仍在系统临时目录；项目自身资产（章程、`test-health.jsonl`、`FLAKY.md`、测试代码）仍在版本库。四类数据的判据见 `SKILL.md`「`.pipeline/`」一节。
- **`PIPELINE_DATA_ROOT` 只给测试与 v1→v2 迁移用**：设了它，`tools/paths.js` 改用 `<它>/projects/<按主树真实路径哈希>`（v1 布局），让旧测试夹具可复用；正常使用不设。旧用户目录数据的显式迁移见 `tools/migrate.js` 与 `MIGRATION.md`。
- 本仓库自身的评估数据只在本机、只给本机看；跨 clone 不共享验证结果、缓存与基线。

## 验证数据（v2.0）

run 记录新增一个顶层字段 `verification`：`{ "mode": "full" | "impact" | "unknown" }`——从 `task.md` 非描述性记录的「- 验证方式：」行读，用于区分：`full`（全量集合）、`impact`（大套件档影响集）、`unknown`（没写）。历史记录（schema 1，没有该字段）照旧可读，按 `unknown` 对待。

验证成本与质量的其它读数在任务记录与临时日志里（不进 run 记录）：
- 全量 / 影响集 / 回落全量的次数与原因（`task.md`「验证方式」与 `executor.md` / `reviewer.md` 的命令、耗时）；
- 验证耗时（各次的 `seconds`）；
- 选跑漏选（周期全量或后续任务全量里发现的、影响集没选中的测试）——按逃逸缺陷处理并记进当次记录；
- 周期全量状态（`main-full.json`：上次全量提交/时间/失败）。

## run 记录（`tools/lint.js`）

`node tools/lint.js --repo-root <path> [--base <分支>] [--id <任务名>] [--set <键>=<值>]` 在**任务 worktree 里**跑：做四项确定性检查、写一份记录。它只回答「该有的东西在不在」，不回答「做得好不好」——后者仍然是审查者与人类开发者的事。

四项检查（判据写死在这份文档与脚本里，别处不另立）：

| 检查 `id` | 查什么 |
|---|---|
| `pipeline-files` | `<repoRoot>/.pipeline/` 下 `task.md`、`progress.md`、`executor.md`、`reviewer.md` 都在且非空 |
| `scope` | `tools/scope_check.js` 的 `outOfScope` 为空（`--base` 传主分支，默认 `main`） |
| `executor-full-test` | 按 `PROTOCOL.md` 核对 `executor.md` 的全量命令或各条影响集命令，以及每条静态检查。每条命令最后一次执行须退出码 0。普通叙述不覆盖执行结果 |
| `reviewer-full-test` | 同上，查 `reviewer.md` |

四项全过 → 退出码 0、`verdict` 是 `ok`；任何一项不过 → 退出码 1、那一项 `ok: false` 且 `detail` 说清缺什么，其余项照常给结论。**某一项自己跑不起来**（文件读不了、`scope_check.js` 退非 0、不是 git 仓库、`--base` 指向不存在的分支）也算它不过——「没得比」不许放过。参数识别不了 → `usage:` 打到标准错误、退出码 2。

记录文件名 `runs/<yyyyMMdd-HHmmss>-<task>.json`：一个任务一个文件、不追加；`<task>` 默认取当前分支名，`--id` 可覆盖。字段：

| 字段 | 含义 |
|---|---|
| `schema` | 记录格式版本，现在是 `1` |
| `task` / `branch` | 任务名（`--id` 或分支名）/ 实际检出的分支名 |
| `finishedAt` | 写完记录的 ISO 时间，带时区 |
| `skillVersion` | `SKILL.md` frontmatter 里的 `version`；找不到是 `null`，不算失败 |
| `docHash` | `sha256(SKILL.md 全文)` 前 12 位；找不到是 `null` |
| `lintVersion` | 检查判据的版本，现在是 `1` |
| `env` | `platform`（`win32` / `darwin` / `linux`）、`shell`（`process.env.SHELL` 的 basename，没有就是 `null`）、`node`（如 `v22.23.2`）、`model`（恒为 `null`：脚本不知道用的是哪个模型） |
| `sizeBucket` | 按 `changedLines` 落 `<50` / `50-500` / `>500`；算不出是 `null` |
| `changedLines` | `git diff --shortstat <base>...HEAD` 的增删行数之和；`<base>` 不存在或 git 报错是 `null` |
| `checks` | 四项检查，每项 `{ id, ok, detail }`，`detail` 是一句话 |
| `metrics` | 十个指标，**初始全是 `null`**——脚本不猜这些数 |
| `pending` | `metrics` 里现在还是 `null` 的键 |
| `verdict` | 四项全过是 `ok`，否则 `checks-failed` |

`skillVersion` 与 `docHash` 取自**脚本自己旁边**的 `SKILL.md`（`__dirname/../SKILL.md`），不是 `--repo-root` 那个仓库：lint 会被用在别人的项目上，那个仓库里没有 `SKILL.md`。

**`--set <键>=<值>` 是补记指标用的**：`node tools/lint.js --repo-root <仓库> --set human_interrupts=2`。它改的是 `runs/` 里**文件名字典序最后那份**记录（前缀是时间，字典序即时间序），改完重算 `pending`。它**不新写记录**——补记是给已经写完的那一轮填数，不是又跑了一轮。`runs/` 空着的时候 `--set` 退 2、标准错误说「还没有记录，先跑一次 lint」。

两条边界写死：

- **键只认 `metrics` 里那十个**。`verdict`、`checks`、`schema` 这些是脚本算出来的结论，不是补记项；键不认识就退 2、标准错误说 `--set 只认指标键：<那个键>（可用的键：…）`，**整批一个字节都不写**（不是先改一半再报错）。理由是记录要供后面跨任务比基线：一个 `--set verdict=ok` 的笔误就能把 `checks-failed` 的记录洗成合格的，比出来的基线是假的。
- **值只认十进制数字**（可带负号与小数，如 `-5`、`2.5`），其余一律按字符串原样存：`1e3`、`0x10`、` 3 `、`Infinity` 都存成字符串，空串存成空串。不用 `Number()` 猜——记录里得能分清「填了 1000」与「写错了 `1e3`」。
- 最新那份记录不是合法 JSON 时退 2，标准错误**一行**点名那个文件、不吐栈。

## 指标口径

指标名用现象本身命名，不用代号、不用比喻——写「审查者误报率」，不写任何需要解释的词。

**最后一列的键名就是 run 记录 `metrics` 里的键**（见上面「run 记录」一节）：改名要两边一起改，记录里的键与这张表对不上时，跨任务比出来的就不是同一个指标了。

| 层 | 指标 | 定义 | 采集 | 记录键名 |
|---|---|---|---|---|
| 1 | 人类打断次数 | 一个任务里「停下来问人类开发者」的次数 | 会话记录 | `human_interrupts` |
| 1 | 本可自决的问题 | 问的问题中，契约已有判据、本不必问的 | 人类开发者标注（不能全自动） | `self_decidable_questions` |
| 1 | 返工 | 人类开发者说「不对，重来」 | 会话记录 | `rework` |
| 2 | 主上下文峰值 | 单次调用最大的 prompt token | 宿主用量字段 | `main_context_peak_tokens` |
| 2 | 子主 token 比 | 所有子代理 token 合计 ÷ 主代理 token | 同上 | `subagent_token_ratio` |
| 2 | 技能自身开销 | `SKILL.md` 加载 token ÷ 任务总 token | 可直接算 | `skill_overhead_ratio` |
| 3 | 交付前拦下的缺陷数 | 宣布完成之前被拦下的问题数：审查者拦下的 + 合并后主树复验拦下的（含注入缺陷） | 审查报告、复验记录 | `defects_caught` |
| 3 | 逃逸缺陷 | 宣布完成之后才发现的缺陷 | 人类开发者补记 | `defects_escaped` |
| 3 | 审查者误报 | 审查报告里被人类开发者判「不是」的条数 | 人类开发者标注 | `reviewer_false_positives` |
| 3 | 审查条数 | 这一轮审查报告里一共几条结论 | 人类开发者标注 | `reviewer_findings` |

## 三条基准

- **规范基线**：契约里的硬断言（调查检索派子代理、worktree 隔离、`.pipeline/` 四件齐、三处验证各跑一次全量测试）。单次违反不报警，**同一规则连续 3 个任务违反**才算；两条断言在同一任务上对立（规则冲突）**无条件上报**。
- **趋势基线**：本机 `baseline.json` 的滚动中位数。指标跳变超过中位数 50% 提示——**先跑满两周攒基线再启用**，现在阈值都是猜的。
- **目标基线**：「停下来问」一节那几个触发条件之外的，见下表。

## 上报判定（草稿）

| 信号 | 触发 | 归因指向 |
|---|---|---|
| 规则连续违反 | 同一规则 3 个任务 | 规则不可执行 / 文档自相矛盾 |
| 规则冲突 | 无条件 | 文档缺陷 |
| 困惑（本可自决的问） | 同类别 ≥3 次 | 契约缺判据 |
| 逃逸缺陷 | 任何 1 次 | 审查或主树复验有洞 |
| 审查者误报 | 率 >30% | 规则在消耗人类开发者注意力 |
| 主上下文超支 | >中位数 50% | 技能自身开销 |
| 环境失败 | 无条件 | `ENVIRONMENT.md` 待补 |
| 扫描脚本自身异常 | 无条件 | 脚本 bug |

**不报的**：单次违反、任务失败本身、被开发项目的 bug、人类开发者主动叫停。

## 上报通道（`tools/issue.js`）

上报通道是 `tools/issue.js`。怎么调用、参数、长度限制与退出码见 `tools/README.md`；本节只定它产出的两样东西——草稿的形状、去重指纹——以及哪些字段允许出门。

### 草稿形状

草稿落在 `issues/<yyyyMMdd-HHmmss>-<n>.md`（`n` 按命中顺序从 1 起，撞名照 `report.js` 的 `-2`/`-3` 规矩）：

```markdown
# [pipeline] <信号>[：<rule_id>]

这份草稿由 pipeline 的 tools/issue.js 生成，人确认后才发

## 字段

- rule_id: lint-pipeline-files
- consecutive_tasks: 3

## 判据

<从报告「## 命中要上报的信号」表里取到的归因；取不到整节省略>

## 链接

https://github.com/<owner>/<repo>/issues/new?title=…&body=…
```

预填链接的 `title` 与 `body` 就是草稿的标题与正文（`## 链接` 一节除外），正文末行是 `<!-- fingerprint: <8 位> -->`。编码、字节上限与截断规则是实现约束，见 `tools/README.md`。

### 指纹与去重

```
fingerprint = sha256(信号 + '\n' + 按键名字典序排好的 '- <键>: <值>' 行，用 '\n' 连接) 的前 8 位十六进制
```

指纹只此一处定义。去重是**跨报告、跨运行**的：指纹在 `issues.json` 里出现过就跳过那条命中（标准输出说「已经生成过：<前 8 位>（<信号>）」），`--force` 才重新生成。截断只改正文渲染，指纹按原值算——值被截过不该变成另一条命中。

记账 `issues.json`：

```json
{
  "schema": 1,
  "items": [
    {
      "fingerprint": "<8 位十六进制>",
      "signal": "<信号>",
      "report": "<那份报告的绝对路径>",
      "draft": "<草稿的绝对路径>",
      "createdAt": "<ISO 时间>"
    }
  ]
}
```

只认 `schema: 1`；文件不存在当空数组。坏掉的 JSON 退 2、标准错误一行点名那个文件，**不覆盖**——那是攒下来的历史，覆盖掉就等于把已经生成过的草稿全忘了。


## 上报内容白名单

issue 草稿只放这些字段，代码、路径、prompt 进不了这个单子：`rule_id`、`consecutive_tasks`（连续任务数）、`ratio`（比例）、`skill_version`、`doc_hash`（`SKILL.md` 内容哈希前 12 位）、`lint_version`、`platform` 与 `shell`（平台与 shell）、`model`（模型标识）、`size_bucket`（任务规模档 `<50 / 50–500 / >500` 行）、`other_rule_id` 与 `human_decision`（冲突时另一条 `rule_id` 与人类开发者怎么裁的，一句话）。

这张单子是**代码里的同一份**：`tools/report.js` 导出 `REPORT_KEYS`，`tools/issue.js` 直接 `require` 它做校验，不抄第二份。命中里出现单子以外的键 → 退 2、标准错误点名那个键与命中信号，一份草稿都不写。

每条被接受的反馈，修复时必须落成一条可机器判的断言或一个种子任务——否则改了没法验证。

## 主代理反馈（参考数据）

每轮结束时主代理按 `templates/feedback.md` 写一份反馈（状态目录 `feedback.md` 或 `<git-common-dir>/pipeline/feedback/`），字段见模板。它不是必填表单、不阻塞流程、不进项目仓库；只作人工评估 pipeline 的参考，不当成指标或自动判定依据。真实读数仍以 `runs/`、回执、台账与原始日志为准。
