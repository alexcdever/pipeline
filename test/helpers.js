// 测试共用的小工具：跑 CLI、建临时目录、造目录链接。
// 文件名不带 .test，所以 node --test "test/*.test.js" 不会把它当测试文件跑。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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

module.exports = { repoRoot, runPaths, withTempDir, makeDirLink, parseStdout };
