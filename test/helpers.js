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
function runPaths(args) {
  return spawnSync(process.execPath, ['tools/paths.js', ...args], { cwd: repoRoot, encoding: 'utf8' });
}

// 建一个系统临时目录，回调里随便用，结束后整个删掉（测试不留垃圾）。
function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-paths-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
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

module.exports = { repoRoot, runPaths, withTempDir, makeDirLink, parseStdout, git, mainWorktreeRootOf, hashOfRealPath };
