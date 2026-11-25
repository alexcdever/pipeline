// 验收标准 3：从指向本仓库的目录链接（win32 是 junction，POSIX 是目录符号链接）
// 进来，算出的 bucket 与真实路径相同——同一仓库不该因为路径不同被分到两个桶。
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { repoRoot, runPaths, withTempDir, makeDirLink, parseStdout } = require('./helpers');

test('从目录链接进来算出的 bucket 与真实路径相同', () => {
  const real = parseStdout(runPaths(['--repo-root', repoRoot])).bucket;
  withTempDir((dir) => {
    const link = path.join(dir, 'repo-link');
    makeDirLink(repoRoot, link);
    const viaLink = runPaths(['--repo-root', link]);
    assert.strictEqual(viaLink.status, 0, viaLink.stderr);
    assert.strictEqual(parseStdout(viaLink).bucket, real);
  });
});

test('从目录链接进来算出的 projectDir 与真实路径相同', () => {
  const real = parseStdout(runPaths(['--repo-root', repoRoot])).projectDir;
  withTempDir((dir) => {
    const link = path.join(dir, 'repo-link');
    makeDirLink(repoRoot, link);
    const viaLink = runPaths(['--repo-root', link]);
    assert.strictEqual(viaLink.status, 0, viaLink.stderr);
    assert.strictEqual(parseStdout(viaLink).projectDir, real);
  });
});
