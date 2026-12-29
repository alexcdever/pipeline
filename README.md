# pipeline

一份纯流程契约：规定 agent 在开发编程项目时，主代理、执行子代理、审查子代理怎么协作，什么算完成，什么不算。

几份 Markdown 加一组 Node.js 确定性工具（`tools/`）：流程契约、术语表、残留恢复手册、环境事实、测试机制、执行层协议、不稳定测试模板、派发材料模板，加一份一次性的迁移说明。工具只做确定性动作（git 盘点、集合差、清场顺序、等待计时），**不含判断步骤**——判断都在契约里；零依赖、用 `node` 直跑。

## 文件

| 文件 | 作用 |
|---|---|
| `SKILL.md` | 流程契约本身——**规则都在这里，也是唯一的权威** |
| `RECOVERY.md` | 残留恢复手册：{登记, 目录, 分支} 三态表（八种组合）、并入判法、repair 与重挂、清场变体。**只在盘点发现残留时才读**，正常任务用不到 |
| `ENVIRONMENT.md` | 环境事实：git 与 Windows/PowerShell 的实测行为（`SO_REUSEADDR` 双监听、`git -C` 静默向上解析、`info/exclude` 裸通配静默跳过等）。**它解释判据的来历，不新增规则**；正文需要理由时才查 |
| `TESTING.md` | 测试机制层：测试章程的字段与缺省锚点、测试怎么分档（单进程/单机/跨机）、push 检查要满足的六条、怎么故意让它失败一次来验证、结构判据那三个工具怎么分发与装在哪、测试的退役与套件体检（含 `test-health.jsonl` 台账）。`SKILL.md`「全量测试」与「结构判据」两节的判据细节全在这里 |
| `PROTOCOL.md` | 执行层协议：宿主侧命令执行设施返回给 agent 的通用外壳（JSON schema、字段含义、`degraded` 标记规则）。`SKILL.md` 只要求「输出可回查、退出码不能代替验收」，包装格式在这里 |
| `GLOSSARY.md` | 术语表 |
| `FLAKY.md` | 不稳定测试排除清单的**模板**：用途、移出日期的含义、四列格式、判定方法、时限到期后会发生什么。第一次真的移出时才复制进项目，位置跟着测试代码走 |
| `templates/` | 派发材料与 `task.md` 的模板：`task.md` 上段 12 字段占位符、派发材料三层各一节。复制后填空，不靠记性枚举 |
| `tools/` | Node.js 确定性工具：`wait_check`（等待判定）、`scope_check`（范围核对集合差）、`residual_scan`（四源盘点）、`cleanup`（保序清场）、`paths`（数据落点）、`lint`（收尾检查 + run 记录）、`report`（滚动基线 + 报告草稿）、`issue`（报告命中 → issue 草稿与预填链接）、`structure_tools`（克隆结构判据三工具）、`test_receipt`（全量测试回执：write/verify）。零依赖 |
| `test/` | 回归测试，平铺一层、文件名 `*.test.js`。**现在覆盖 `tools/paths.js`、`tools/lint.js`、`tools/report.js`、`tools/issue.js`、`tools/structure_tools.js`、`tools/test_receipt.js`、`tools/cleanup.js`（只测 `collectLinks`）**——`residual_scan`、`scope_check`、`wait_check` 这三个还没有测试，改坏它们不会有东西报警。夹具与共用小工具是 `test/helpers.js`、`test/lint-fixture.js`、`test/report-fixture.js`、`test/issue-fixture.js`、`test/fixtures/`（文件名都不带 `.test`，不进 glob）。跑法见下面「本仓库自己的测试」 |
| `MIGRATION.md` | 从前一版（带 `pipeline_tools` 的那版）迁过来的一次性清理清单。**不是契约的一部分** |
| `EVAL.md` | 评估口径：技能自身的数据落在哪、指标叫什么、什么叫异常、什么要上报、上报的草稿长什么样。**只管口径，时机归 `SKILL.md`** |

## 哪里说了算

同一件事只在一个文件里说全，别处指过来。加新内容前先看它属于哪一类：

| 事实 | 主人 |
|---|---|
| 规则与判据（该做什么、什么算完成、例外） | `SKILL.md` |
| 词义 | `GLOSSARY.md` |
| 测试分档、测试章程、测试的退役与套件体检、push 检查判据、结构判据的工具机制 | `TESTING.md` |
| 执行结果字段 | `PROTOCOL.md` |
| 平台事实（git、Windows/PowerShell、包管理器、宿主执行层的实测行为） | `ENVIRONMENT.md` |
| 残留怎么处置 | `RECOVERY.md` |
| 技能自身的数据、run 记录、指标、上报 | `EVAL.md` |
| 工具怎么调用（命令、参数、退出码） | `tools/README.md` |

会变的数（阈值、次数、时限、行数上限、字节数）只出现在它的主人那里，别处写指针或者不写数。

**这八类之外还有一类：副本。** `FLAKY.md`、`templates/*.md`、`MIGRATION.md` 会被复制到技能目录之外、在没有 `SKILL.md` 的地方使用，所以允许它们自带一份判据——但必须在文首写明它是副本、冲突时以谁为准。没写这句声明的重复，算没守住这张表。

## 用词也归它管

契约里有一节「用词」：这套流程产出的文字用日常的中文词、不自造缩写（不写 AC、TQ 这类，缩写第一次出现就判错）、项目里的东西用它本来的名字、编号不当名字用；写给人类开发者的话按他不熟这套流程来写——不默认他认得内部的比喻和说法。**下游多半是 AI**，写下来的话会被下一轮的 AI 当成「已经确立的说法」再抄一遍，所以这条约定待在 `SKILL.md` 里，不放成一份没人会点开的风格文档。

## 用起来

把整个目录放进宿主的技能目录——`SKILL.md` 会引用同目录的 `GLOSSARY.md`、`RECOVERY.md`、`ENVIRONMENT.md`、`TESTING.md`、`PROTOCOL.md`、`FLAKY.md` 与 `MIGRATION.md`，单读它一份会让那几处引用悬空。`RECOVERY.md` 只在盘点发现残留时才需要读，`ENVIRONMENT.md` 只在要弄清「为什么判据长这样」时才需要读，但文件都得在场。

**用之前先看 `SKILL.md` 的「硬前提」。** 不满足的话，这个技能不适用——它没有降级模式，也不接受同一个上下文既实现又审查。

## 全量测试是硬要求

**项目里全部自动化测试跑一遍，要在四个地方各跑一次、各是绿的**：执行者回报完成前、审查者下结论前、主树复验时、含代码文件的提交被 push 到远端之前。前三个靠角色纪律（各自跑、各自的结论里写下命令与结果），**最后一个必须由项目侧自动化强制**——只在流程里要求没用，人类开发者手工 push、别的 agent push 都绕得过去。

**但那道检查挂在哪里、长什么样，本技能不做规定。** 契约只写「必须机器强制」；六条判据、分层（快速集合/全量集合）、push 检查怎么验证它真能拦，都收在同目录的 `TESTING.md` 里。

## 收尾检查：`tools/lint.js`

任务收尾时，用一个确定性命令把「这一轮该有的东西在不在」查一遍，并把这一轮落成一份记录：

```
node tools/lint.js --repo-root <worktree 路径> [--base <主分支>] [--id <任务名>] [--set <键>=<值>]
```

查什么、`--set` 的边界、run 记录的字段，都在 `EVAL.md`「run 记录」；`PIPELINE_DATA_ROOT` 的用途在 `EVAL.md`「数据落在哪」；命令参数与退出码见 `tools/README.md`。这里不重列。

## 本仓库自己的测试

现在 `tools/paths.js`、`tools/lint.js`、`tools/report.js`、`tools/issue.js` 有回归测试，放在 `test/`；`tools/` 下另外四个脚本还没有。从仓库根跑：

```
node --test "test/*.test.js"
```

只用 `node:test` 与 `node:assert`，零依赖，不需要 `package.json`。**看 `# tests` 与 `# fail`，不要只看退出码**：这个 glob 一个文件都没匹配到时，Node 会退 0 并打印 `# tests 0`。

测试不在仓库里建任何东西，跑完 `git status` 应当还是干净的。仓库外它写两处，都是自己建、自己删：系统临时目录（临时仓库、临时 worktree、指向本仓库的 junction、`PIPELINE_DATA_ROOT` 指的假数据目录），以及系统数据目录 `pipeline\projects\` 下按临时目录算出的那个桶目录（`--ensure` 那条测试要验它真能建出来；落点见 `EVAL.md`）。`lint.js` 的测试一律把 `PIPELINE_DATA_ROOT` 指到临时目录，**不碰真实数据目录**。

## 出处

「按资源分三档」（单进程 / 单机 / 跨机）与「先让测试自带环境、再给剩下的分配实例」出自 *Software Engineering at Google*（O'Reilly 2020）第 11 章「Testing Overview」（`abseil.io/resources/swe-book/html/ch11.html`）。**不照抄该书的任何比例数字**（80/15/5、70/20/10 等），也不要求代码覆盖率——那是 Google 在其规模下的经验值，写死成阈值只会变成形式主义；照抄的只有三条判据：按资源分类、约束要能被工具强制、测试自带环境。

> 该书给出的不稳定率经验是「接近 1% 时测试开始失去价值」：本项目不稳率明显偏高时，第 12 条会频繁因与改动无关的原因变红——那不是规则有问题，是测试集合需要治理，按第 9 条交人类开发者裁决，别默默重跑。

## 这里没有的东西

三个常被混起来的名词，本技能只处理第二件：**混沌工程**（给系统主动注入故障、看韧性）不写进契约，有这类标准时当成一条验收标准的实现方式即可；**不稳定测试**（测试自己有随机性、是缺陷不是类型）的处置见 `GLOSSARY.md`「不稳定测试」条与 `FLAKY.md`；**变异测试**（工具改坏源码、检验测试质量）为可选，见「验收标准」一节「判断权在审查者」。

## 许可证

MIT，见 `LICENSE`。
