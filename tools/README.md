# tools/ —— 确定性工具

这一组 Node.js 脚本只做**确定性动作**：git 盘点、集合差、清场顺序、等待计时。**不含判断步骤**——判断都在 `SKILL.md` 契约里；它们输出枚举结论或集合差，契约按结论指派动作。零依赖、用 `node` 直跑。

| 脚本 | 干什么 | 契约位置 |
|---|---|---|
| `wait_check.js` | 等子代理回报期间判「在干活还是卡住了」：读三条信号、两个时限、检查节奏与进程状态，输出 `in-progress / stalled-dead / stalled-livelock / absolute-limit` | 「流程」第 4 步、第 5 步 |
| `scope_check.js` | 范围核对的集合差：实际改动集 − `task.md` scope 块 − 已声明作废提交，输出 `outOfScope` / 干净 / 仅含作废项 | 「流程」第 5 步 |
| `residual_scan.js` | 「恢复」四发现源盘点，输出命中表 | 「`.pipeline/`」一节「恢复」 |
| `cleanup.js` | 第 7 步保序清场：取条目 → 停进程 → 清产物 → 删 exclude → 摘链接 → `worktree remove --force` → `branch -D` → 清日志，每步读回校验、失败报「停在第几步」 | 「流程」第 7 步 |
| `paths.js` | 技能自身数据的落点解析：用户级数据目录（Windows/macOS/Linux 三处）、按主工作树真实路径哈希分桶（同一个仓库的所有 worktree 共用一个桶）。别的脚本通过 `require` 拿路径 | `EVAL.md`「数据落在哪」 |

脚本与契约冲突时以契约为准——脚本只是执行器，判据、顺序、例外都由契约写死。
