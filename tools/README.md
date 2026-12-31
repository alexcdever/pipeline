# tools/ —— 确定性工具

这一组 Node.js 脚本只做**确定性动作**：git 盘点、集合差、清场顺序、等待计时。**不含判断步骤**——判断都在 `SKILL.md` 契约里；它们输出枚举结论或集合差，契约按结论指派动作。零依赖、用 `node` 直跑。

| 脚本 | 干什么 | 契约位置 |
|---|---|---|
| `wait_check.js` | 等子代理回报期间判「在干活还是卡住了」：读三条信号、两个时限、检查节奏与进程状态，输出 `in-progress / stalled-dead / stalled-livelock / absolute-limit` | 「流程」第 4 步、第 5 步 |
| `scope_check.js` | 范围核对的集合差：实际改动集 − `task.md` scope 块 − 已声明作废提交，输出 `outOfScope` / 干净 / 仅含作废项 | 「流程」第 5 步 |
| `residual_scan.js` | 「恢复」四发现源盘点，输出命中表 | 「`.pipeline/`」一节「恢复」 |
| `cleanup.js` | 第 7 步保序清场：取条目 → 停进程 → 清产物 → 删 exclude → 摘链接（只摘 worktree 自己的链接，不穿 junction 进主树）→ `worktree remove --force` → `branch -D`，每步读回校验、失败报「停在第几步」（临时日志由主代理在脚本成功之后按开头抄下的路径删除） | 「流程」第 7 步 |
| `paths.js` | 技能自身数据的落点解析（v2）：`<git-common-dir>/pipeline/`，同一仓库所有 worktree 共享、不同 clone 隔离；非 git 或不可写明确报错（退出 2），不回退用户目录。别的脚本通过 `require` 拿路径；`PIPELINE_DATA_ROOT` 仅测试与迁移覆盖（v1 桶布局） | `EVAL.md`「数据落在哪」 |
| `lint.js` | 任务收尾的四项确定性检查（四文件齐、范围没越、执行者与审查者各记了验证命令或影响集与退出码），写一份 run 记录（含 `verification.mode`）到 `<git-common-dir>/pipeline/runs/` 下；退出码 0 全过 / 1 有项不过 / 2 用法错误或非 git 仓库 | `EVAL.md`「run 记录」 |
| `report.js` | 从 `runs/` 的逐任务记录算滚动基线，照 `EVAL.md`「上报判定」判出「该上报的信号」，写一份待审草稿到桶的 `reports/` 下；退出码 0 没命中 / 1 有命中 / 2 用法错误、没有记录、记录坏了 | `EVAL.md`「上报判定」 |
| `issue.js` | 读最新一份报告「## 上报字段」里的命中，每条生成一份草稿到桶的 `issues/` 下、打印一条 GitHub 预填链接，按指纹记账去重；退出码 0 没有新草稿 / 1 生成了新草稿 / 2 用法错误、没有报告、报告或记账坏了、链接超 8192 字节、取不到仓库 | `EVAL.md`「上报通道」 |
| `structure_tools.js` | 把结构判据三个工具（unclebob/crapper、dryer、mutator）并排装进 `<worktree>/.pipeline/tools/`，输出各自提交号；按上游所需接口约束解析器版本，逐个检查导入、模块路径和启动，失败记入 `errors`；`--update` 拉最新；`--source <dir>` 从同机已有克隆复制（改写 `.venv` editable 路径）；`--offline` 只从 `--source`/共享缓存复制（含 `language-pack/` 语法包缓存）；缓存目录在写出后可由新工作树离线复用；首次安装要联网（克隆、pip、下载语法包）；`--seed-cache` 仅在三项检查全部成功后更新（缺省 `<git-common-dir>/pipeline/cache/structure-tools`；`PIPELINE_STRUCTURE_CACHE` 仅测试用）；git clone 失败自动回退用缓存。退出码 0 成功 / 1 有仓库失败 / 2 用法错误 | `TESTING.md`「结构判据是另外一类」 |
| `test_receipt.js` | 全量验证回执与周期状态（v2）：`run` 必须与 `AGENTS.md`「测试」节的全量集合命令、静态检查命令原文一致且当前检出分支就是目标 ref，实跑全量+静态命令、检查不漂移后原子写 `<git-common-dir>/pipeline/test-receipt.json`（schema 2，含提交/树/ref/主机/平台/依赖指纹/命令/时间/日志；开跑先作废旧回执，失败/超时/漂移不写并在 main 记失败）；`verify` 严格核验（提交、树、干净、ref 尖端且缺省等于当前分支、主机/平台/node、锁文件指纹、命令与章程一致、`commands`/`runs` 覆盖全量+每条静态且每条 exit 0、24h、时间合法）；`status` 判周期全量是否到期（首次即到期；每 5 次合并或 7 天；失败暂停；退出 0 到期 / 1 未到期）；`invalidate` 删回执。**没有手写 write**。用法错误 2 | `TESTING.md`「全量验证回执」「周期全量」 |
| `migrate.js` | v1→v2 显式迁移：把旧用户数据目录里确认归属本仓库的 `runs/ reports/ issues/ baseline.json` 复制到 `<git-common-dir>/pipeline/`（不覆盖已有、不删旧数据；回执与缓存不迁移）；默认演练，`--apply` 才写 | `MIGRATION.md`「v2.0 存储迁移」 |

脚本与契约冲突时以契约为准——脚本只是执行器，判据、顺序、例外都由契约写死。

## lint.js：查「这一轮该有的东西在不在」

```
node tools/lint.js --repo-root <path> [--base <分支>] [--id <任务名>] [--set <键>=<值>]
```

在**任务的 worktree 里**跑。`--repo-root` 缺省取当前目录，`--base` 缺省 `main`。四项检查各查什么、什么算不过，见 `EVAL.md`「run 记录」；本文件只记怎么调用。

### run 记录

写到 `require('./paths').projectDir(repoRoot)` 下的 `runs/`，文件名 `<yyyyMMdd-HHmmss>-<task>.json`：一个任务一个文件、不追加。字段、来源，以及算不出来时填什么，见 `EVAL.md`「run 记录」。

### `--set`：补记指标

```
node tools/lint.js --repo-root <仓库> --set human_interrupts=2
```

`metrics` 里那十个指标脚本不猜，初始全是 `null`、并出现在 `pending` 里。事后有了数用 `--set <键>=<值>` 补进去：它改的是 `runs/` 里**文件名字典序最后那份**记录（前缀是时间，字典序即时间序），改完重算 `pending`，**不新写记录**。`runs/` 空着时退 2、标准错误说「还没有记录，先跑一次 lint」。

键与值的边界（为什么只认那十个键、为什么只认十进制数字）见 `EVAL.md`「run 记录」，这里不重述。

## issue.js：把命中变成待人确认的链接与草稿

```
node tools/issue.js --repo-root <path> [--repo <owner/name>] [--force]
```

读桶里 `reports/` 下**字典序最后**那份报告（时间戳前缀就是时间序），只看其中的「## 上报字段」一节：每条「### 命中 n：信号」加它下面那些「- 键: 值」行算一条命中。每条命中做三件事——写一份草稿到 `issues/`、打印一行 GitHub 预填链接、往 `issues.json` 记一笔。它**不发网络请求、不调 `gh`**：发不发由人点那条链接决定。

**去重靠指纹。** 指纹在 `issues.json` 里出现过就跳过（标准输出打一行「已经生成过：<前 8 位>（<信号>）」），所以同一件事跨报告、跨运行只生成一份草稿；`--force` 无视记账重新生成一份，并追加一条记账项。指纹怎么算、草稿长什么样，见 `EVAL.md`「上报通道」。

- **仓库 slug** 取 `git remote get-url origin`，认 `git@github.com:owner/repo[.git]`、`https://github.com/owner/repo[.git]`、`ssh://git@github.com/owner/repo[.git]` 三种写法；取不到就退 2，不猜一个。`--repo owner/name` 优先于远端，形式不是正好一个斜杠也退 2。
- **字段必须落在白名单里**（`EVAL.md`「上报内容白名单」）。出现白名单外的键 → 退 2、标准错误点名那个键与命中信号，**一份草稿都不写**：跳过那个键等于把残缺的草稿当完整的发出去。
- **自由文本截断**：`human_decision` 与 `rule_id` 超过 200 字符时，标题与正文里都截成前 200 字符加「（截断）」。指纹仍按原值算——值被截过不该变成另一条命中。
- **链接上限 8192 字节**：整条预填链接到顶就退 2、标准错误一行点名那条命中与实测字节数（GitHub 只会回 414，不如当场炸）。超限发生在所有草稿与 `issues.json` 落盘之前，所以要么全写、要么一份不写。正文严格百分号编码（空格 `%20`、加号 `%2B`、井号 `%23`、& `%26`、换行 `%0A`），不用 `URLSearchParams`——它把空格写成 `+`。

退出码：**0** 没有新草稿（全生成过、或报告里没有命中）、**1** 生成了至少一份新草稿、**2** 用法错误 / 还没有报告 / 报告或 `issues.json` 坏了 / 预填链接超 8192 字节 / 取不到仓库 slug。用法错误先打 `usage:` 一行再打原因一行；`--help` 不实现，未知参数一律按用法错误处理。

### `PIPELINE_DATA_ROOT`

设了它，`tools/paths.js` 的 `dataRoot()` 就用它的值，桶结构照旧（`<它>/projects/<桶>/`）。**它是给测试用的，正常使用不该设**——理由见 `EVAL.md`「数据落在哪」。