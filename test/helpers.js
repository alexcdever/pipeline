// 测试共用的小工具：跑 CLI、建临时目录、造目录链接。
// 文件名不带 .test，所以 node --test "test/*.test.js" 不会把它当测试文件跑。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

// 仓库根：测试文件在 test/ 下，上一层就是根。用绝对路径，不依赖调用者的 cwd。
const repoRoot = path.resolve(__dirname, '..');

// 用当前这个 node 跑 tools/paths.js，cwd 固定仓库根——和人类从仓库根跑一致。
// options.env 是「额外加上」的环境变量；PIPELINE_DATA_ROOT 传 undefined 表示从子进程里删掉它，
// 用来验「不设时行为与原来一致」。
function runPaths(args, options) {
  const childEnv = { ...process.env, ...((options && options.env) || {}) };
  if (!options || !('PIPELINE_DATA_ROOT' in (options.env || {}))) delete childEnv.PIPELINE_DATA_ROOT;
  else if (options.env.PIPELINE_DATA_ROOT === undefined) delete childEnv.PIPELINE_DATA_ROOT;
  return spawnSync(process.execPath, ['tools/paths.js', ...args], { cwd: repoRoot, encoding: 'utf8', env: childEnv });
}

// 建一个系统临时目录，回调里随便用，结束后整个删掉（测试不留垃圾）。
// 前缀按调用方区分（paths / lint），临时目录里一眼能看出是谁留下的。
function withTempDir(fn, prefix = 'pipeline-paths-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// 跑 lint.js 与跑 paths.js 的两点区别：
// 1. 脚本用绝对路径——cwd 要留给被测仓库（不带 --repo-root 的那条用例就靠它）；
// 2. PIPELINE_DATA_ROOT 必须指到临时目录，不设它 lint 就会往真实的系统数据目录里写记录。
// env 与 runPaths 同一种写法：值写成 undefined 表示从子进程里删掉这个变量
// （验「没有 SHELL 时是 null」那条就靠它——本机环境里 SHELL 可能本来就有）。
function runLint(args, options) {
  const { cwd = repoRoot, dataRoot, env } = options || {};
  const childEnv = { ...process.env, ...(env || {}) };
  for (const [key, value] of Object.entries(env || {})) {
    if (value === undefined) delete childEnv[key];
  }
  if (dataRoot === undefined) delete childEnv.PIPELINE_DATA_ROOT;
  else childEnv.PIPELINE_DATA_ROOT = dataRoot;
  const script = path.join(repoRoot, 'tools', 'lint.js');
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', env: childEnv });
}

// 跑 report.js。与 runLint 同一套：脚本用绝对路径（cwd 留给被测仓库），
// PIPELINE_DATA_ROOT 必须指到临时目录——不设它 report 会去读真实的系统数据目录。
function runReport(args, options) {
  const { cwd = repoRoot, dataRoot, env } = options || {};
  const childEnv = { ...process.env, ...(env || {}) };
  for (const [key, value] of Object.entries(env || {})) {
    if (value === undefined) delete childEnv[key];
  }
  if (dataRoot === undefined) delete childEnv.PIPELINE_DATA_ROOT;
  else childEnv.PIPELINE_DATA_ROOT = dataRoot;
  const script = path.join(repoRoot, 'tools', 'report.js');
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', env: childEnv });
}

// 跑 issue.js。与 runReport 同一套：脚本用绝对路径（cwd 留给被测仓库），
// PIPELINE_DATA_ROOT 必须指到临时目录——不设它 issue 会去读写真实的系统数据目录。
function runIssue(args, options) {
  const { cwd = repoRoot, dataRoot, env } = options || {};
  const childEnv = { ...process.env, ...(env || {}) };
  for (const [key, value] of Object.entries(env || {})) {
    if (value === undefined) delete childEnv[key];
  }
  if (dataRoot === undefined) delete childEnv.PIPELINE_DATA_ROOT;
  else childEnv.PIPELINE_DATA_ROOT = dataRoot;
  const script = path.join(repoRoot, 'tools', 'issue.js');
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', env: childEnv });
}

// win32 用 junction（不需要管理员权限），其余平台用目录符号链接。
function makeDirLink(target, linkPath) {
  fs.symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
}

// CLI 的输出是 JSON；解析失败时把原始输出带进错误里，否则排查时只剩一句 SyntaxError。
function parseStdout(result) {
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error('标准输出不是 JSON（退出码 ' + result.status + '）：\n' + result.stdout + '\n标准错误：\n' + result.stderr);
  }
}

// 跑一条 git 命令。失败时把退出码与标准错误带进错误里，别让断言停在「状态不是 0」。
function git(args, cwd) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.error) throw new Error('起不了 git：' + result.error.message);
  if (result.status !== 0) {
    throw new Error('git ' + args.join(' ') + ' 退出码 ' + result.status + '：\n' + result.stderr);
  }
  return result;
}

// 主工作树根：共同 .git 目录的上一级。测试自己按判据算一遍，不复用实现里的函数。
function mainWorktreeRootOf(dir) {
  const common = git(['rev-parse', '--git-common-dir'], dir).stdout.trim();
  return path.dirname(path.resolve(dir, common));
}

// 「按真实路径哈希」的独立实现：用在不是 git 仓库的目录、以及主工作树根上。
function hashOfRealPath(p) {
  let real = fs.realpathSync(p);
  if (process.platform === 'win32') real = real.toLowerCase();
  return crypto.createHash('sha256').update(real).digest('hex').slice(0, 16);
}

module.exports = {
  repoRoot, runPaths, runLint, runReport, runIssue, withTempDir, makeDirLink, parseStdout, git, mainWorktreeRootOf, hashOfRealPath,
};
