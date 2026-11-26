# 评估口径

这一份定义「怎么量这个技能自己」：数据落在哪、指标叫什么、什么叫异常、什么要上报。它只管口径——什么时候扫、谁扫、扫完干什么，契约（`SKILL.md`）说了算；与契约冲突时以契约为准。

**现在两半都有了**：数据只写本机、只给本机看；上报是「生成草稿加一条预填链接，人类开发者确认后才发」，`tools/issue.js` 只做前一半——它**不联网、不提交**。

## 数据落在哪

技能自己产生的数据分两处，寿命不同：

- **任务寿命内的**（本次扫描结果、待审报告草稿）：进 `<worktree>/.pipeline/`，跟 worktree 一起清场。
- **跨任务的**（逐任务记录、滚动基线）：进用户级数据目录——`%LOCALAPPDATA%\pipeline\`（Windows）、`~/Library/Application Support/pipeline/`（macOS）、`$XDG_STATE_HOME/pipeline/` 或 `~/.local/state/pipeline/`（Linux）。按主工作树的真实路径的哈希分桶（`tools/paths.js`）：同一个仓库的所有 worktree 共用一个桶，在 worktree 里写的数据主工作树读得到，不同仓库的桶互不影响。**落点解析只走 `tools/paths.js`**——它是唯一知道「放哪」的地方，别处不自己拼路径。

**项目目录零改动**：不建目录、不改 `.gitignore`、不进提交——理由与「临时文件」一节相同：放进别人的仓库就可能被 `git add -A` 捡走。

记录结构（按桶）：

```
projects/<桶>/
  runs/<时间>-<id>.json    一个任务一个文件，不追加（并行写入会写坏共享文件）
  reports/<时间>.md        待人类开发者审阅的草稿
  issues/<时间>-<n>.md     待人类开发者确认后发的 issue 草稿
  issues.json              已生成草稿的指纹记账（跨报告去重靠它）
  baseline.json            由 runs/ 滚动算出的中位数
```

**`PIPELINE_DATA_ROOT` 是给测试用的**：设了它就顶替上面那个用户级数据目录，桶结构照旧（`<它>/projects/<桶>/`）。不设它，测试就会往真实数据目录里写记录，跟真实的任务记录混在一起。**正常使用不该设这个变量**——设了，数据就不在用户级目录里了，跨任务看基线时会找不到。

## run 记录（`tools/lint.js`）

`node tools/lint.js --repo-root <path> [--base <分支>] [--id <任务名>] [--set <键>=<值>]` 在**任务 worktree 里**跑：做四项确定性检查、写一份记录。它只回答「该有的东西在不在」，不回答「做得好不好」——后者仍然是审查者与人类开发者的事。

四项检查（判据写死在这份文档与脚本里，别处不另立）：

| 检查 `id` | 查什么 |
|---|---|
| `pipeline-files` | `<repoRoot>/.pipeline/` 下 `task.md`、`progress.md`、`executor.md`、`reviewer.md` 都在且非空 |
| `scope` | `tools/scope_check.js` 的 `outOfScope` 为空（`--base` 传主分支，默认 `main`） |
| `executor-full-test` | `executor.md` 里同时有 `task.md` 记的那条全量测试命令、和一处 `退出码` 或 `exit code` 后跟数字 |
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

- **规范基线**：契约里的硬断言（调查检索派子代理、worktree 隔离、`.pipeline/` 四件齐、四个地方各跑一次全量测试）。单次违反不报警，**同一规则连续 3 个任务违反**才算；两条断言在同一任务上对立（规则冲突）**无条件上报**。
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

```
node tools/issue.js --repo-root <path> [--repo <owner/name>] [--force]
```

读桶里 `reports/` 下字典序最后那份报告，把「## 上报字段」里的每条命中变成一份草稿加一条 GitHub 预填链接。**它不联网、不提交**：链接打印到标准输出，人点开、看完、自己按发送。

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

预填链接的 `title` 与 `body` 就是草稿的标题与正文（`## 链接` 一节除外），正文末行是 `<!-- fingerprint: <8 位> -->`。**正文严格百分号编码**：空格 `%20`、加号 `%2B`、井号 `%23`、& `%26`、换行 `%0A`；不用 `URLSearchParams`（它把空格写成 `+`，人点开就是另一段文字）。整条链接必须短于 **8192 字节**，到顶就退 2、标准错误一行点名那条命中与实测字节数；超限发生在构造期，盘上一份草稿都不留。`human_decision` 与 `rule_id` 超过 **200 字符**时，标题与正文里都截成前 200 字符加「（截断）」。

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

### 仓库与退出码

slug 取 `git remote get-url origin`（认 `git@github.com:owner/repo[.git]`、`https://github.com/owner/repo[.git]`、`ssh://git@github.com/owner/repo[.git]`）；取不到退 2，不猜。`--repo owner/name` 优先于远端，形式不是正好一个斜杠也退 2。

退出码：**0** 没有新草稿 / **1** 生成了至少一份新草稿 / **2** 用法错误、还没有报告、报告或 `issues.json` 坏了、预填链接超 8192 字节、取不到仓库 slug。

## 上报内容白名单

issue 草稿只放这些字段，代码、路径、prompt 进不了这个单子：`rule_id`、`consecutive_tasks`（连续任务数）、`ratio`（比例）、`skill_version`、`doc_hash`（`SKILL.md` 内容哈希前 12 位）、`lint_version`、`platform` 与 `shell`（平台与 shell）、`model`（模型标识）、`size_bucket`（任务规模档 `<50 / 50–500 / >500` 行）、`other_rule_id` 与 `human_decision`（冲突时另一条 `rule_id` 与人类开发者怎么裁的，一句话）。

这张单子是**代码里的同一份**：`tools/report.js` 导出 `REPORT_KEYS`，`tools/issue.js` 直接 `require` 它做校验，不抄第二份。命中里出现单子以外的键 → 退 2、标准错误点名那个键与命中信号，一份草稿都不写。

每条被接受的反馈，修复时必须落成一条可机器判的断言或一个种子任务——否则改了没法验证。