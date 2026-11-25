#!/usr/bin/env node
// paths —— 技能自身数据的落点解析（EVAL.md「数据落在哪」）。只做确定性解析，不含判断。
// 用法:
//   node tools/paths.js --repo-root <path> [--ensure]
//   其他 tools/*.js 里 require('./paths') 拿 dataRoot() / projectBucket() / projectDir()。
// 输出 JSON: { dataRoot, projectDir, runsDir, reportsDir, baselineFile, bucket }
// --ensure: 把 projectDir/runsDir/reportsDir 建出来（幂等）。
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

function arg(n, def) { const i = process.argv.indexOf('--' + n); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def; }

// 测试用：设了 PIPELINE_DATA_ROOT 就顶替下面按平台算出来的那个目录，桶结构照旧
// （<它>/projects/<桶>/）。正常使用不该设——设了就会写到真实数据目录之外去。
function dataRoot() {
  const override = process.env.PIPELINE_DATA_ROOT;
  if (override) return override;
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'pipeline');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'pipeline');
  }
  const state = process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state');
  return path.join(state, 'pipeline');
}

// 主工作树根：git 的「共同 .git 目录」的上一级。在 worktree 里跑这条命令拿到的仍是
// 主工作树的 .git，所以同一个仓库的所有 worktree 都归到同一个根。
// 不是 git 仓库、没装 git、输出为空时返回 null，由调用方退回传进来的路径。
function gitCommonDirParent(repoRoot) {
  const result = spawnSync('git', ['-C', repoRoot, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' });
  if (result.error || result.status !== 0) return null;
  const reported = String(result.stdout).trim();
  if (!reported) return null;
  return path.dirname(path.resolve(repoRoot, reported));
}

// 同一个进程里同一个路径只解析一次：CLI 会对同一个根调 projectDir() 与 projectBucket()，
// 不缓存就多起两次 git。
const mainRootCache = new Map();

function mainWorktreeRoot(repoRoot) {
  const real = fs.realpathSync(repoRoot);
  const cached = mainRootCache.get(real);
  if (cached !== undefined) return cached;
  const fromGit = gitCommonDirParent(real);
  const root = fromGit === null ? real : fs.realpathSync(fromGit);
  mainRootCache.set(real, root);
  return root;
}

// 桶 = 主工作树根的真实路径的哈希：同一个仓库的所有 worktree 共用一个桶，worktree 里写的
// 数据主工作树读得到。用 realpathSync 解符号链接：同一仓库从不同路径进来（/tmp 与
// /private/tmp、Windows 短名与长名、junction）会算成同一桶。
function projectBucket(repoRoot) {
  let p = mainWorktreeRoot(repoRoot);
  if (process.platform === 'win32') p = p.toLowerCase(); // 大小写不敏感
  return crypto.createHash('sha256').update(p).digest('hex').slice(0, 16);
}

function projectDir(repoRoot) {
  return path.join(dataRoot(), 'projects', projectBucket(repoRoot));
}

module.exports = { dataRoot, projectBucket, projectDir };

if (require.main === module) {
  const repoRoot = arg('repo-root');
  const ensure = process.argv.includes('--ensure');
  if (!repoRoot) {
    console.error('usage: node tools/paths.js --repo-root <path> [--ensure]');
    process.exit(2);
  }
  let root;
  try {
    root = fs.realpathSync(repoRoot);
  } catch (e) {
    console.error('--repo-root 不存在或不可读: ' + repoRoot);
    process.exit(2);
  }
  const dir = projectDir(root);
  const result = {
    dataRoot: dataRoot(),
    projectDir: dir,
    runsDir: path.join(dir, 'runs'),
    reportsDir: path.join(dir, 'reports'),
    baselineFile: path.join(dir, 'baseline.json'),
    bucket: projectBucket(root),
  };
  if (ensure) {
    fs.mkdirSync(result.runsDir, { recursive: true });
    fs.mkdirSync(result.reportsDir, { recursive: true });
  }
  console.log(JSON.stringify(result, null, 2));
}
