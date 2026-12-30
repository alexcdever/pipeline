# 从旧版本迁过来

> 规则见 `SKILL.md` 第 1 步「清旧版残留」与例外表里 `.gitignore` 那一行；本文件只是把一次性的清理清单讲完整，不另立规则。

**这份文件不是契约的一部分。** 它是一次性的清理说明，做完就该忘掉；规则在 `SKILL.md`，词在 `GLOSSARY.md`。

新流程不读旧版的任何产物，所以换技能目录这件事本身零成本。但旧版在**项目仓库里**留下的东西要清一次——其中一条不清就会真的坏。

## 前提

不满足其中任何一条，就**别照下面的清单做**：

- **这个项目里没有还在跑的旧任务。** 旧版 worktree 里的中间态（规划 stage 文件、`progress.jsonl`、`amendments.json`、freeze 哈希、`goal.json`）在新流程里**没有对应物**，翻译不过来。等它结束，或者明说放弃，再动。
- **你接受删掉旧证据。** 旧证据的前提是「证据进 Git、永久归档」——新 `SKILL.md` 明确否定了这件事（「证据不进入 Git」「做完就清场」）。删它是有意为之，不是损失。

## 旧版留下了什么

旧版（`legacy-tools-v0.18.0`）除了 `SKILL.md`，还会往项目里放这些：

| 路径 | 是什么 | 处置 |
|---|---|---|
| `pipeline_tools/` | 旧版的 Python 机械闸门（`python -m pipeline_tools task validate / gate pre-merge / …`） | 删 |
| `references/` `templates/` `scripts/` `bin/` `tests/` | 旧版的契约文档、任务单模板、脚本，以及它自己的测试 | 删，**但要先确认是旧版带进来的** |
| `docs/tasks/` | 旧版放「进行中或待派发」任务单的地方 | 删里面的旧任务单 |
| `.pipeline/<task-id>/` | 阶段报告与机器结果：`<task-id>.md`、`executor-report.md`、`executor-result.json`、`review-report.md`、`reviewer-result.json`、`final-check.md`、`final-result.json`、`finalization.json` | 全部删除并取消跟踪 |
| `.pipeline/archive/<task-id>.md` | 终态任务单的隔离区 | 同上 |

**未跟踪、但可能还在的项目本地文件**（旧版的 `.gitignore` 只挡了其中一部分）：`.pipeline/config.json`（审批策略，旧版要手工创建）、`.pipeline/recovery-index.json`、`.pipeline/metrics/`、`.pipeline/<task-id>/<task-id>-progress.jsonl`。一并删。

`tests/`、`bin/`、`scripts/`、`docs/`、`references/`、`templates/` 这几个名字太通用，**多半也有你自己的东西在里面**。删之前先看一眼那是谁的：

```bash
git log --oneline -- pipeline_tools references templates tests bin scripts docs
```

条目全是旧版的阶段提交，才整块删；有自己的提交就只挑出来。

## 唯一的硬阻塞：`.gitignore` 与已跟踪的 `.pipeline/`

新 `SKILL.md` 要求 `.gitignore` **在创建第一个 worktree 之前**就提交 `/.worktrees/` 与 `/.pipeline/`。旧版的 `.gitignore` 里**没有** `/.pipeline/`——旧版的设计恰恰是把证据提交进 Git。

而且 **`.gitignore` 对已跟踪的文件无效。** 旧项目里 `.pipeline/` 下的文件是被跟踪的，所以光加一行 ignore 没有用：执行子代理的 `git add -A` 照样会把 `.pipeline/` 的改动提进分支。必须先取消跟踪。

## 清单

在主工作树根目录执行。

**1. 补 `.gitignore`**

```
/.worktrees/
/.pipeline/
```

`/.worktrees/` 旧版本来就有，留着；`/.pipeline/` 是新增的那一条。

**2. 取消跟踪并删除旧证据（不可逆）**

```bash
git status --porcelain -- .pipeline   # 有本地改动先停下确认，别强删
git rm -r --cached --ignore-unmatch .pipeline   # 取消跟踪（不存在或本就未跟踪时不报错）
rm -rf .pipeline   # 从工作区删除旧证据
```

```powershell
git status --porcelain -- .pipeline   # 有本地改动先停下确认，别强删
git rm -r --cached --ignore-unmatch .pipeline   # 取消跟踪
Remove-Item -Recurse -Force .pipeline   # 从工作区删除旧证据
```

取消跟踪只在 index 里，**先把它落进提交**（`git commit`，或并入步骤 6 那次提交），不然建第一个 worktree 时检出的是旧 HEAD 树，`.pipeline/` 在那里仍被跟踪，`.gitignore` 照样失效。

**3. 删掉旧版带进来的工具、模板与任务单**

```bash
# POSIX（Linux/macOS/WSL/git-bash）：先按上面 git log 确认六目录归属
for d in pipeline_tools references templates scripts bin tests; do
  [ -d "$d" ] || continue
  git status --porcelain -- "$d" | grep -q . && { echo "$d 有改动，先确认再删"; continue; }
  git rm -r --ignore-unmatch "$d" || { echo "$d 的 git rm 失败，停下来查原因"; continue; }
  rm -rf "$d"
done
# docs/tasks 逐文件按标记筛选后删除，禁止整目录 rm -rf
git grep -l -E 'Task ID:|pipeline-contract' -- docs/tasks || true
grep -rlE 'Task ID:|pipeline-contract' docs/tasks --exclude-dir=.git 2>/dev/null || true
```

```powershell
# Windows PowerShell（5.1 与 7+）
foreach ($d in 'pipeline_tools','references','templates','scripts','bin','tests') {
  if (-not (Test-Path $d)) { continue }
  if (git status --porcelain -- $d) { Write-Host "$d 有改动，先确认再删"; continue }
  git rm -r --ignore-unmatch $d; if ($LASTEXITCODE -ne 0) { Write-Host "$d 的 git rm 失败，停下来查原因"; continue }
  Remove-Item -Recurse -Force $d
}
# docs/tasks 用 Get-ChildItem + Select-String 逐文件筛选后删除，禁止整目录删除
Get-ChildItem docs/tasks -File -Recurse | Select-String -Pattern 'Task ID:|pipeline-contract' | Select-Object -ExpandProperty Path -Unique
```

**4. 去掉 `.gitattributes` 里无对象的属性**

`.pipeline/** -text` 没有对象后删除；`docs/tasks/*.md -text` 只有在 `docs/tasks/` 下不再保留任何项目自有 Markdown 时才删除，否则保留它。

```text
docs/tasks/*.md -text   # 按上面的条件删除这一行
.pipeline/** -text
```

保留 `* text=auto eol=lf`，除非它本来就不存在；不要仅为迁移新增它。

**5. 清掉旧版遗留的 worktree**

```bash
git worktree list
```

`.worktrees/` 下每个目录都是一个旧任务（旧版也用这个父目录）。目录已被手工删掉、`git worktree list` 还列着的（stale 登记）先 `git worktree prune`，再删分支。其余逐个——**先按步骤 3 那套认归属**（目录里有旧版 `.pipeline/` 痕迹、或分支可确认是旧任务），认不出的别动、问人类开发者；新版任务也挂在这个父目录下，别误删在跑的任务：

```bash
git worktree remove .worktrees/<task-id>   # 留有未提交改动或未跟踪文件的加 --force
git branch -D <task-id>                    # -D 会静默丢掉未并入的提交；删前先 `git log <主分支>..<task-id>` 看一眼，确认没有要留的再删
```

**6. 提交一次**

先确认工作区只剩本清单产生的改动（有别的东西先按项目惯例处置），再提交；嫌 `git add -A` 太宽的，只 add 实际还存在的新增/修改路径，并用 `git add -u`（或 `git add -A`）暂存步骤 2/3 产生的删除——`.pipeline/` 的删除已随步骤 2 的 `git rm --cached` 进了 index，不用再 add（它已从磁盘消失，写进 pathspec 会 fatal）。

```bash
git add -A
git commit -m "清除 pipeline v0.18 残留"
```



## v2.0 存储迁移（用户级数据目录 → 仓库公共 git 目录）

v2.0 起 pipeline 的运行状态全部落在每个仓库自己的 `<git-common-dir>/pipeline/`（`queue.md`、回执、周期状态、`runs/ reports/ issues/ baseline.json`、`cache/structure-tools/`），不再读写用户级数据目录。

旧数据**不删、不自动搬**。要保留旧指标/报告/建议的，显式跑一次迁移（默认演练，`--apply` 才写）：

```bash
node tools/migrate.js --repo-root <主工作树> [--from <旧数据根>] [--apply]
```

- `--from` 不写时按 v1 平台规则取：Windows `%LOCALAPPDATA%\pipeline`；macOS `~/Library/Application Support/pipeline`；Linux `$XDG_STATE_HOME/pipeline` 或 `~/.local/state/pipeline`。
- 只复制确认归属本仓库的 `projects/<按主树真实路径哈希>/` 下的 `runs/`、`reports/`、`issues/`、`issues.json`、`baseline.json`；不覆盖新位置已有文件；不删旧文件。
- 不迁移回执（旧回执 schema 1 已失效）与 `cache/structure-tools`（按需重建）。
- 幂等：再跑一次不会重复写。迁移后旧目录可自行处置（pipeline 不再读取）。
