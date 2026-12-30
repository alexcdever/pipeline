# 环境事实

这一份收集**工具本身的真实行为**：命令怎么报错、系统怎么骗人、哪条路能走通。正文（`SKILL.md`）只写判据与证据要求，需要解释「为什么判据长这样」时来这里查。

**每一条都是实测过的**，改它之前先按它跑一次——把实测结果改掉写回去，比留一条过时的「常识」更糟。

**它只解释判据的来历，不新增规则。** 与 `SKILL.md` 冲突时以 `SKILL.md` 为准。

**遇到哪类事查哪一节**（不用全读）：

- 范围核对 / diff 漏文件 → 「git」节（两点 `git diff`、`git -C` 四种坏法、`git branch -D` 占用）
- 清场删不动、链接穿透 → 「git」节（`worktree remove` 穿透、`clean -ffdx`、`.gitignore` 已跟踪无效）与「Windows 与 PowerShell」节（`Permission denied`、rename 不可信）
- `info/exclude` 条目 / 裸通配 → 「git」节
- 端口能起、进程号判据 → 「Windows 与 PowerShell」节（双监听、`Get-NetTCPConnection` 只回一行、`Start-Process -PassThru`）
- Rust / Cargo 冷编译、共享 target 与 sccache → 「Rust / Cargo」节（sccache 装了但没配 `RUSTC_WRAPPER` 的，比共享 target 更省磁盘，应提示人类开发者配上）
- `node_modules` / pnpm 复用 → 「Node / pnpm」节
- 退出码、临时目录回收、`--no-verify`、钩子生效 → 「宿主执行层」节

## git

**两点 `git diff <主分支> <id>` 会漏掉主分支前移后别人的提交。** 它比较的是两个尖端快照，merge-base 之后主分支上落的提交不出现在结果里；要和 merge-base 比（`git diff <主分支>...<id>`），或逐条看 `git log --name-only <主分支>..<id>` 的文件清单。

**`worktree remove --force` 的递归删除会顺着 junction / symbolic link 穿透到目标本身**（行为随 git 版本而异，但每一种都留坏现场），而且绕过回收站——一次清场就足以把 gitignore 的数据目录连同几 GB 数据库删光（真实事故：worktree 里为跑测试建了指向主树 `data/` 的 junction，清场时主库连同备份、staging 全被删）。git 2.56.0.windows.4 实测：目标**不再被穿透**（完好），但 junction 本身没被删掉、连同父目录残留在原地，且登记已被移除——正好造出 `RECOVERY.md` 的「目录在、登记不在」格。所以无论哪个版本，清场都要先摘链接再删树。

**`info/exclude` 是全局的。** 它挂在公共 gitdir 上（`git rev-parse --git-common-dir` 所指那份），条目对主树和所有 worktree 同时生效。写成裸目录或裸通配（`out/`、`*.log`）时，并行中的别的任务、以及主树里的合法文件会被 `git add -A` **静默跳过**，不报错、不改退出码，一路到主树复验才发现少了文件。所以条目要锚定到具体路径并带 `<id>`。

**私有 gitdir 的 `info/exclude` Git 不读。** worktree 自带的那个 `.git` 文件指向的私有目录里写什么都不生效，要写公共那份。

**`git -C <目录>` 的 `.git` 文件有四种坏法，两种报错、两种静默。** `.git` 文件**整个消失**（目录被删空）或它**指向另一个有效 gitdir**（比如被改成指向主仓）时，`git -C` 静默向上解析或解析到那个仓库——返回主树的 HEAD 与 status，exit 0、看起来一切正常；`.git` 内容**格式坏**或它**指向不存在的 gitdir** 时反而报 `invalid gitfile format` / `gitfile does not point to a valid repository`，exit 128。所以「报错」不等于「能发现坏现场」，静默的两种才危险：判某个 worktree 的状态要用 `git worktree list --porcelain`，或者先 `git rev-parse --show-toplevel` 自证站在哪个仓里。

**`git branch -D` 遇到 worktree 占用会报 `cannot delete branch`。** 反过来则安全：`worktree remove` 不删分支，所以先 `worktree remove --force` 再 `branch -D`，两条都跑完才干净。顺序反了就是分支删不掉，或者操作中断后留下一条指向已删目录的 stale 登记（`git worktree list` 里看得见）。

**`git clean -ffdx` 会删掉整个 `.worktrees/`。** 第二个 `-f` 才删嵌套仓库，`-fdx` 不带它反而跳过；带上的那次清掉的是**正在进行的工作**，不是缓存。

**`git add -A` 会把项目里的临时目录一起捡进提交。** 项目里建 `.tmp/` 之类的目录，执行者一提交就进去了。

**`.gitignore` 对已跟踪的文件不起作用。** 旧版留下的 `.pipeline/` 若已被跟踪，光写进 `.gitignore` 不够，要 `git rm -r --cached` **并落进提交**；只改 index 不提交时，建 worktree 检出旧 HEAD 会让它照样被跟踪。

## Windows 与 PowerShell

**同一端口可以被多个进程同时监听。** 双方都 LISTEN、都不报错（`SO_REUSEADDR` 一类的套接字选项允许共享绑定），请求只会落到其中一个。所以「端口能起」不足以判断 worktree 里没有残留进程：它常常起得来，然后复验打到 **worktree 的代码**上，拿到假通过。

**`Get-NetTCPConnection` 在双监听者下常只回一行，进程号还会交替。** 两个进程命令行可能逐字相同，于是「按端口反查进程号」这条路在两个进程同时监听时不可靠；`netstat -ano` 才看得到两行。

**`Rename-Item` 对一个还有进程当前目录指向它（工作目录在那个目录里）的目录，仍可能成功。** 只有在目录里有打开的文件句柄时才失败。所以 rename 成功**不能**证明没进程，它是不可靠的间接信号。

**`worktree remove` 在 Windows 上遇到文件占用会 `Permission denied`。** 而它失败之前已经删掉了文件与 `.pipeline/`、也移除了登记，只留下一个空目录加 `.git` 文件与分支。这一格极难辨认，处置见 `RECOVERY.md`。

**`Start-Process -PassThru`（POSIX（类 Unix 系统）：`cmd & echo $!`）拿到的进程号要记下来。** 这是唯一可靠的停机依据；进程号丢了就只能按 `SKILL.md` 第 9 条问人类开发者。

## Rust / Cargo

**Cargo 的新鲜度判定按 mtime，不按文件内容。** worktree 共享 target 时，cargo 拿源文件 mtime 比 fingerprint 记录的 mtime 判新旧：源文件 mtime 旧于上次编译记录（检出文件的时间戳），就判定「没变」、直接复用产物，**哪怕源码内容不同**。实测（同一 crate 两个 worktree 各写不同的 `pub const`，共享 target 构建）：后构建的 worktree 0.7s「Finished」，rmeta 里仍是前一个 worktree 的值——`cargo build` 报成功但产出错代码。对本技能的主树复验场景这个污染是真的：任务 worktree 编过、合并后主树 `cargo build`，主树文件 mtime 旧于指纹记录，编译被跳过、复验测的是 worktree 的代码而不是合并后的代码。

**`CARGO_TARGET_DIR` 共享目录只省 registry 依赖，省不掉本地 crate。** 新 worktree 检出的源码 mtime 总是比上次编译记录新（检出时刻即修改时刻），本地 crate 必然重编；省的是 `~/.cargo/registry` 下依赖 crate 那份（指纹相同、mtime 不被检出刷新）。某 610 包项目 26–30min → 约 2min 的加速就来自依赖命中，不是本地 crate。**结论：worktree 各自的 `target/` 是必须的隔离，不要跨 worktree 共享 `CARGO_TARGET_DIR`。**

**共享 target 下多个 cargo 构建在 `debug/.cargo-build-lock` 上串行排队**（报 `Blocking waiting for file lock on build directory`）。

**sccache 是 worktree 场景的正解，命中率不低。** 它缓存的是编译产物本身（rlib/o），不依赖 `target/` 目录；`SCCACHE_BASEDIRS` 把绝对路径前缀抹平后，跨 worktree、跨 target 删除都能复用。实测（`[build] rustc-wrapper = "sccache"` + `SCCACHE_BASEDIRS` 指向 home）：同目录 `cargo clean` 后重建 99.6% 命中、跨 worktree 72.7% 命中。装了 sccache 但没配 `RUSTC_WRAPPER`/`rustc-wrapper` 的，派发前提示人类开发者配上。例外：生成式 workspace 把 crate 挂成绝对路径 `path` 依赖时（例：nsh 给每个 checkout 生成 `.nsh/rust` 容器 crate），每个 checkout 是不同 `PackageId`，本地 crate 在这一层不分桶——`SCCACHE_BASEDIRS` 归一化的是 rustc 参数与 CWD，改不了 `PackageId`；但那只影响本地 crate 一段，registry 依赖照命中，不是「几乎零命中」。

**`cargo clean` 不存在「只清本 worktree」的语义。** 各 worktree 用各自 `target/` 时，`cargo clean` 清的是本树；共享 target 下裸 `cargo clean` 删整个目录——所有 worktree 一起遭殃。`cargo clean -p <spec>` 只按 package 清，不区分哪个 checkout 编的。

**dev profile 体积控制用环境变量注入，不落配置文件。** `debug="line-tables-only"` + `incremental=false` 实测 `target/` 2.6G → 1.9G（`incremental/` 55M → 0），但 `line-tables-only` 拿不到变量值、调试只剩行号，写进全局或仓库配置会影响人交互调试。子代理跑一次构建/测试用 `CARGO_PROFILE_DEV_DEBUG=line-tables-only CARGO_PROFILE_DEV_INCREMENTAL=false` 注入（实测两条都生效，`incremental` 参数消失即关），只对那次调用生效，零残留。

## Node / pnpm

**pnpm 复用的不是 `node_modules`，是它下面的内容寻址 store。** `node_modules/.pnpm` 里的文件与 `pnpm store path` 所指的全局 store 是同一份数据（Windows 下 `fsutil hardlink list` 可见两者互为硬链接）；顶层条目是 `SYMLINKD`，但只指向**本树内**的 `.pnpm`，不越出 worktree。实测：首个目录装完后，第二个目录 `pnpm add` 同版本包约 1.3s。所以 worktree 的等价方案是「每棵树一份 `node_modules`，共用同一个 store」——与 Cargo 共享 target 同一层，且没有 build-lock 那类串行点：并发 `install` 只向 store 追加内容寻址的新条目，不互踩。

**`node_modules` 本身按名字寻址，一份目录只能装一套版本**——这与 Cargo target 的本质区别：指纹分桶让不同代码状态的产物在一个 target 里共存，`node_modules/<包名>` 一个位置只放得下一个版本。所以它不能跨 worktree 共享；共享发生在 store 层，各树仍各写各的 `.pnpm`。同一 store 里不同版本并存，锁文件分叉的分支也各装各的。

**直接把 `node_modules` 用 junction 指到主树或共享目录，落进 git 一节记的同一个坑**：`worktree remove --force` 顺着链接把目标删光。`node_modules` 保持每棵树一份实体目录。

**store 与 `node_modules` 必须在同一卷上。** 硬链接不能跨卷：仓在 `D:`、store 在 `C:`（`pnpm store path` 可查）时退化为整目录复制——安装仍快、缓存仍命中，但磁盘省不下来，和 store 共享的预期不符。

**npm / yarn classic 只有一层缓存等价。** `~/.npm` 的 cacache 同样内容寻址、跨 worktree 共享，省掉下载；但每棵树仍要完整解压出自己的 `node_modules`——省网络，不省磁盘与安装时间。这一段的 pnpm 结论对它们不成立。

## 宿主执行层

这一节记实测到的平台事实；判据在契约里，这里只留「判据为什么长这样」。

- **退出码只说明进程正常退出。** 测试数量、失败用例、构建产物、迁移状态都不在退出码里，只能从测试工具的机器可读输出、项目适配器或明确的后置验证里拿——通用 `preview` 里推断不出来。判据见 `SKILL.md` 第 6 条与 `PROTOCOL.md`「业务语义在哪里」。
- **系统临时目录会被回收。** 长输出日志放在那里，过一段时间可能就读不到；日志读不到时按证据缺失处理、重跑取回（`SKILL.md`「证据与恢复」）。
- **`--no-verify` 这类开关只要存在就一定会被用。** 纯钩子方案挡得住「忘了跑」，挡不住「故意不跑」，人类开发者手工 push、别的 agent push 都绕得过去。这就是「进入共享主干前要有不可绕过的验证门禁」的原因（`SKILL.md` 第 12 条、`TESTING.md`「进入共享主干前的验证」）。没有 CI 的项目由本地全量验证 + 周期兜底补上，不假装有门禁。
- **装好的钩子不等于生效。** 实测到的四种静默放行：路径写错、可执行位没设、在 worktree 里钩子目录不生效、CI 配了但没设成必需检查。所以验证只有一个办法——故意让它失败一次（`TESTING.md`「进入共享主干前的验证」）。
- **通过 SSH 起的 dsh 会话里有两个实测坑。** macOS 上 `/tmp` 是指向 `/private/tmp` 的符号链接，`--add-dir` 给 `/tmp/...` 会被沙箱拒（要求物理路径），要用 `/private/tmp/...`。Windows 上从 SSH 用 `workspace-write` 起 dsh 时，pwsh 子进程起不来（`0xC0000142`）、经 junction 指向的技能目录也读不了；换 `--permission-mode danger-full-access` 正常。契约只管「状态目录可写」，选哪种模式是宿主侧的事。
- **Windows PowerShell 5.1 重定向 native 命令的 stderr 会抛 `NativeCommandError` 并可能丢掉输出文件**（全量跑完才发现 `stdout.txt/meta.json` 没写出来）。采集 stdout/stderr 用 `cmd /c "<命令> > out.txt 2>&1"` 或 `Start-Process -RedirectStandardOutput/-RedirectStandardError`；PowerShell 7 无此坑。

- **仓库级状态的落点是 `<git-common-dir>/pipeline/`**（`git rev-parse --git-common-dir`）。macOS 上 `/tmp` 与 `/private/tmp` 是符号链接关系，路径要 `realpath` 后再比；同一仓库的不同 clone 的公共 git 目录不同，天然隔离。agent 沙箱只允许写工作树时，子代理不要写仓库级状态（回执、队列由主代理写），报回由主代理处理；不要退回用户根目录。
- **后台全量 / 隔离工作树**：宿主支持后台任务或独立 worktree 时，周期全量应固定提交、用独立 worktree 与隔离的测试资源实例；Windows 上从 SSH 起的 dsh 会话需 `danger-full-access` 或等价权限才能起子进程（见上）。宿主不支持后台时同步跑。同一分支同时只允许一个全量在跑，锁文件在 `pipeline/receipt.lock`。
- **仓库里没有 CI**：个人项目和不少公司项目没有 CI；摸底识别不到可靠远端门禁时，按「本地全量 + 回执」路径工作，不要把「必须有 CI」当成前提。

这一节只增补新的平台事实，不加判据；要改判据，去改上面指的那几处。
