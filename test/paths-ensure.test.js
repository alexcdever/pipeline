// 验收标准 6：--ensure 把 runsDir 与 reportsDir 建出来，而且可以重复跑。
// 注意：--ensure 建的是系统数据目录下的桶目录，不在仓库里；测试自己建、自己删。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { runPaths, withTempDir, parseStdout } = require('./helpers');

function ensureIn(repoDir) {
  return runPaths(['--repo-root', repoDir, '--ensure']);
}

// 只删这个测试自己造出来的桶目录：先确认它确实在 dataRoot 下面，删错地方比留垃圾更糟。
function removeProjectDir(out) {
  const dataRoot = path.resolve(out.dataRoot) + path.sep;
  const projectDir = path.resolve(out.projectDir);
  assert.ok(projectDir.startsWith(dataRoot), 'projectDir 不在 dataRoot 下：' + projectDir);
  fs.rmSync(projectDir, { recursive: true, force: true });
}

test('--ensure 之后 runsDir 与 reportsDir 真实存在', () => {
  withTempDir((repoDir) => {
    const result = ensureIn(repoDir);
    assert.strictEqual(result.status, 0, result.stderr);
    const out = parseStdout(result);
    try {
      assert.ok(fs.statSync(out.runsDir).isDirectory(), 'runsDir 没建出来：' + out.runsDir);
      assert.ok(fs.statSync(out.reportsDir).isDirectory(), 'reportsDir 没建出来：' + out.reportsDir);
    } finally {
      removeProjectDir(out);
    }
  });
});

test('同一条 --ensure 命令再跑一次，退出码仍是 0，输出不变', () => {
  withTempDir((repoDir) => {
    const first = ensureIn(repoDir);
    assert.strictEqual(first.status, 0, first.stderr);
    const out = parseStdout(first);
    try {
      const second = ensureIn(repoDir);
      assert.strictEqual(second.status, 0, '第二次跑退出码 ' + second.status + '，标准错误：' + second.stderr);
      assert.deepStrictEqual(parseStdout(second), out);
    } finally {
      removeProjectDir(out);
    }
  });
});
