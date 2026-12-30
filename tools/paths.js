#!/usr/bin/env node
// paths —— 技能自身数据的落点解析（EVAL.md「数据落在哪」）。只做确定性解析，不含判断。
// v2.0：所有状态以本地 Git 仓库为单位，落在 <git-common-dir>/pipeline/；不同 worktree 共享，不同 clone 隔离。
// 正常运行不读用户目录、XDG、LOCALAPPDATA。
// 用法:
//   node tools/paths.js --repo-root <path> [--ensure]
// 输出 JSON: { commonDir, projectDir, runsDir, reportsDir, issuesDir, cacheDir, baselineFile }
// 退出码: 0 成功 / 2 用法错误、路径不存在或不是 git 仓库。
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function arg(n, def) { const i = process.argv.indexOf('--' + n); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def; }

// 只给测试与 v1→v2 迁移脚本用：把状态放到仓库外的临时目录，沿用 v1 的 <override>/projects/<桶> 布局。
// 正常运行不设它；不设时一律走 Git 公共目录。
function legacyOverride() {
  return process.env.PIPELINE_DATA_ROOT || null;
}

// 公共 Git 目录（绝对路径）。不是 git 仓库、没装 git、输出为空时抛错。
function gitCommonDir(repoRoot) {
  const real = fs.realpathSync(repoRoot);
  const result = spawnSync('git', ['-C', real, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' });
  if (result.error) throw new Error('跑不了 git：' + result.error.message);
  if (result.status !== 0) throw new Error('不是 git 仓库：' + real);
  const reported = String(result.stdout).trim();
  if (!reported) throw new Error('git 没有报出公共目录：' + real);
  return fs.realpathSync(path.resolve(real, reported));
}

function projectDir(repoRoot) {
  const override = legacyOverride();
  if (override) {
    // 仅测试/迁移用：v1 的桶按主工作树根哈希算，保持旧测试夹具可复用。
    const common = gitCommonDir(repoRoot);
    const mainRoot = fs.realpathSync(path.dirname(common));
    const crypto = require('node:crypto');
    let p = mainRoot;
    if (process.platform === 'win32') p = p.toLowerCase();
    const bucket = crypto.createHash('sha256').update(p).digest('hex').slice(0, 16);
    return path.join(override, 'projects', bucket);
  }
  return path.join(gitCommonDir(repoRoot), 'pipeline');
}

function subdir(repoRoot, name) {
  return path.join(projectDir(repoRoot), name);
}

module.exports = {
  gitCommonDir,
  projectDir,
  runsDir: (repoRoot) => subdir(repoRoot, 'runs'),
  reportsDir: (repoRoot) => subdir(repoRoot, 'reports'),
  issuesDir: (repoRoot) => subdir(repoRoot, 'issues'),
  cacheDir: (repoRoot) => subdir(repoRoot, 'cache'),
  cacheStructureDir: (repoRoot) => path.join(subdir(repoRoot, 'cache'), 'structure-tools'),
  baselineFile: (repoRoot) => path.join(projectDir(repoRoot), 'baseline.json'),
};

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
  let dir;
  let common;
  try {
    dir = projectDir(root);
    common = gitCommonDir(root);
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  const result = {
    commonDir: common,
    projectDir: dir,
    runsDir: path.join(dir, 'runs'),
    reportsDir: path.join(dir, 'reports'),
    issuesDir: path.join(dir, 'issues'),
    cacheDir: path.join(dir, 'cache'),
    baselineFile: path.join(dir, 'baseline.json'),
  };
  if (ensure) {
    fs.mkdirSync(result.runsDir, { recursive: true });
    fs.mkdirSync(result.reportsDir, { recursive: true });
  }
  console.log(JSON.stringify(result, null, 2));
}
