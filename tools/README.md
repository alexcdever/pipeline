# tools/ —— 确定性工具

这一组 Node.js 脚本只做**确定性动作**：git 盘点、集合差、清场顺序、等待计时。**不含判断步骤**——判断都在 `SKILL.md` 契约里；它们输出枚举结论或集合差，契约按结论指派动作。零依赖、用 `node` 直跑。

| 脚本 | 干什么 | 契约位置 |
|---|---|---|
| `wait_check.js` | 等子代理回报期间判「在干活还是卡住了」：读三条信号、两个时限、检查节奏与进程状态，输出 `in-progress / stalled-dead / stalled-livelock / absolute-limit` | 「流程」第 4 步、第 5 步 |
| `scope_check.js` | 范围核对的集合差：实际改动集 − `task.md` scope 块 − 已声明作废提交，输出 `outOfScope` / 干净 / 仅含作废项 | 「流程」第 5 步 |
| `residual_scan.js` | 「恢复」四发现源盘点，输出命中表 | 「`.pipeline/`」一节「恢复」 |
| `cleanup.js` | 第 7 步保序清场：取条目 → 停进程 → 清产物 → 删 exclude → 摘链接 → `worktree remove --force` → `branch -D` → 清日志，每步读回校验、失败报「停在第几步」 | 「流程」第 7 步 |
| `paths.js` | 技能自身数据的落点解析：用户级数据目录（Windows/macOS/Linux 三处）、按主工作树真实路径哈希分桶（同一个仓库的所有 worktree 共用一个桶）。别的脚本通过 `require` 拿路径；设了环境变量 `PIPELINE_DATA_ROOT` 就顶替用户级数据目录（**只给测试用**） | `EVAL.md`「数据落在哪」 |
| `lint.js` | 任务收尾的四项确定性检查（四文件齐、范围没越、执行者与审查者各记了全量测试命令与退出码），写一份 run 记录到桶的 `runs/` 下；退出码 0 全过 / 1 有项不过 / 2 用法错误 | `EVAL.md`「run 记录」 |
| `report.js` | 从 `runs/` 的逐任务记录算滚动基线，照 `EVAL.md`「上报判定」判出「该上报的信号」，写一份待审草稿到桶的 `reports/` 下；退出码 0 没命中 / 1 有命中 / 2 用法错误、没有记录、记录坏了 | `EVAL.md`「上报判定」 |
| `issue.js` | 读最新一份报告「## 上报字段」里的命中，每条生成一份草稿到桶的 `issues/` 下、打印一条 GitHub 预填链接，按指纹记账去重；退出码 0 没有新草稿 / 1 生成了新草稿 / 2 用法错误、没有报告、报告或记账坏了、链接超 8192 字节、取不到仓库 | `EVAL.md`「上报通道」 |

脚本与契约冲突时以契约为准——脚本只是执行器，判据、顺序、例外都由契约写死。

## lint.js：查「这一轮该有的东西在不在」

```
node tools/lint.js --repo-root <path> [--base <分支>] [--id <任务名>] [--set <键>=<值>]
```

在**任务的 worktree 里**跑。`--repo-root` 缺省取当前目录，`--base` 缺省 `main`。它只做四项检查、不下判断：

1. `pipeline-files`——`.pipeline/` 下 `task.md`、`progress.md`、`executor.md`、`reviewer.md` 都在且非空；
2. `scope`——`tools/scope_check.js` 的 `outOfScope` 为空；
3. `executor-full-test`——`executor.md` 里有 `task.md` 记的那条全量测试命令，和一处 `退出码`/`exit code` 后跟数字；
4. `reviewer-full-test`——同上，查 `reviewer.md`。

任何一项自己跑不起来（读不了文件、`scope_check.js` 退非 0、不是 git 仓库）也算那项不过：`ok: false`，`detail` 带一句原始错误。**「没得比」不许放过。**

### run 记录

写到 `require('./paths').projectDir(repoRoot)` 下的 `runs/`，文件名 `<yyyyMMdd-HHmmss>-<task>.json`：一个任务一个文件、不追加。字段与判据的口径见 `EVAL.md`「run 记录」——这里只列形状：

```json
{
  "schema": 1,
  "task": "<分支名；--id 可覆盖>",
  "branch": "<当前检出的分支名>",
  "finishedAt": "<ISO 时间，带时区>",
  "skillVersion": "<SKILL.md 的 version>",
  "docHash": "<sha256(SKILL.md 全文) 前 12 位>",
  "lintVersion": "1",
  "env": { "platform": "win32|darwin|linux", "shell": "<pwsh|bash|null>", "node": "v22.23.2", "model": null },
  "sizeBucket": "<50|50-500|>500",
  "changedLines": 0,
  "checks": [ { "id": "...", "ok": true, "detail": "一句话" } ],
  "metrics": { "human_interrupts": null, "...": null },
  "pending": ["<metrics 里仍是 null 的键>"],
  "verdict": "ok|checks-failed"
}
```

`skillVersion` 与 `docHash` 读的是**脚本自己旁边**的 `SKILL.md`（`__dirname/../SKILL.md`），不是 `--repo-root` 那个仓库——lint 也会用在别人的项目上，那边没有 `SKILL.md`，找不到就填 `null`，不算失败。`env.model` 恒为 `null`（脚本不知道用了哪个模型），`env.shell` 取 `process.env.SHELL` 的 basename、没有就是 `null`。`changedLines` 来自 `git diff --shortstat <base>...HEAD` 的增删行数之和，算不出填 `null`，`sizeBucket` 跟着填 `null`。

### `--set`：补记指标

```
node tools/lint.js --repo-root <仓库> --set human_interrupts=2
```

`metrics` 里那十个指标脚本不猜，初始全是 `null`、并出现在 `pending` 里。事后有了数用 `--set <键>=<值>` 补进去：它改的是 `runs/` 里**文件名字典序最后那份**记录（前缀是时间，字典序即时间序），改完重算 `pending`，**不新写记录**。`runs/` 空着时退 2、标准错误说「还没有记录，先跑一次 lint」。

两条边界：

- **键只认那十个指标**。`verdict` / `checks` / `schema` 是脚本算出来的结论，不许 `--set`——否则一个笔误就能把 `checks-failed` 洗成 `ok`，跨任务比基线时看不出来。键不认识 → 退 2、标准错误打 `--set 只认指标键：<那个键>（可用的键：…）`，整批一个字节都不写。
- **值只认十进制数字**（`-5`、`2.5` 是数字），其余原样存字符串：`1e3`、`0x10`、` 3 `、`Infinity` 都不会被 `Number()` 吃掉，空串就是空串。
- 最新那份记录不是合法 JSON → 退 2、标准错误一行点名文件，不吐栈。

## issue.js：把命中变成待人确认的链接与草稿

```
node tools/issue.js --repo-root <path> [--repo <owner/name>] [--force]
```

读桶里 `reports/` 下**字典序最后**那份报告（时间戳前缀就是时间序），只看其中的「## 上报字段」一节：每条「### 命中 n：信号」加它下面那些「- 键: 值」行算一条命中。每条命中做三件事——写一份草稿到 `issues/`、打印一行 GitHub 预填链接、往 `issues.json` 记一笔。它**不发网络请求、不调 `gh`**：发不发由人点那条链接决定。

**去重靠指纹**：`sha256(信号 + '\n' + 按键名字典序排好的 '- 键: 值' 行，用 '\n' 连接)` 取前 8 位十六进制。指纹在 `issues.json` 里出现过就跳过（标准输出打一行「已经生成过：<前 8 位>（<信号>）」），所以同一件事跨报告、跨运行只生成一份草稿。`--force` 无视记账重新生成一份，并追加一条记账项。指纹的定义与草稿形状写在 `EVAL.md`「上报通道」，这里只列用法。

- **仓库 slug** 取 `git remote get-url origin`，认 `git@github.com:owner/repo[.git]`、`https://github.com/owner/repo[.git]`、`ssh://git@github.com/owner/repo[.git]` 三种写法；取不到就退 2，不猜一个。`--repo owner/name` 优先于远端，形式不是正好一个斜杠也退 2。
- **字段必须落在白名单里**（`EVAL.md`「上报内容白名单」）。出现白名单外的键 → 退 2、标准错误点名那个键与命中信号，**一份草稿都不写**：跳过那个键等于把残缺的草稿当完整的发出去。
- **自由文本截断**：`human_decision` 与 `rule_id` 超过 200 字符时，标题与正文里都截成前 200 字符加「（截断）」。指纹仍按原值算——值被截过不该变成另一条命中。
- **链接上限 8192 字节**：整条预填链接到顶就退 2、标准错误一行点名那条命中与实测字节数（GitHub 只会回 414，不如当场炸）。超限发生在所有草稿与 `issues.json` 落盘之前，所以要么全写、要么一份不写。正文严格百分号编码（空格 `%20`、加号 `%2B`、井号 `%23`、& `%26`、换行 `%0A`），不用 `URLSearchParams`——它把空格写成 `+`。

退出码：**0** 没有新草稿（全生成过、或报告里没有命中）、**1** 生成了至少一份新草稿、**2** 用法错误 / 还没有报告 / 报告或 `issues.json` 坏了 / 预填链接超 8192 字节 / 取不到仓库 slug。用法错误先打 `usage:` 一行再打原因一行；`--help` 不实现，未知参数一律按用法错误处理。

### `PIPELINE_DATA_ROOT`

设了它，`tools/paths.js` 的 `dataRoot()` 就用它的值，桶结构照旧（`<它>/projects/<桶>/`）。**它是给测试用的**：测试把记录写进系统临时目录，不去碰真实的用户级数据目录。**正常使用不该设**——设了，记录就不在用户级目录里了，跨任务的基线会找不到。
