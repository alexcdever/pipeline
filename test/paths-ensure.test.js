// 验收标准 6：--ensure 把 runsDir 与 reportsDir 建出来，而且可以重复跑。
// 注意：--ensure 建的是系统数据目录下的桶目录，不在仓库里；测试自己建、自己删。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { runPaths, withTempDir, parseStdout } = require('./helpers');

// 先不带 --ensure 跑一次，只为拿到桶目录的位置：确认它在测试开始前不存在，结束时才敢删。
// 万一临时目录落在某个仓库里，桶目录可能就是别人的（甚至本仓库主树那个），删错比留垃圾更糟。
function locateProjectDir(repoDir) {
  const out = parseStdout(runPaths(['--repo-root', repoDir]));
  assert.strictEqual(fs.existsSync(out.projectDir), false,
    '桶目录在 --ensure 之前就存在，不是这个测试建的，不删：' + out.projectDir);
  return out;
}

function ensureIn(repoDir) {
  const located = locateProjectDir(repoDir);
  return { result: runPaths(['--repo-root', repoDir, '--ensure']), located };
}

// 只删这个测试自己造出来的桶目录：先确认它确实在 dataRoot 下面。
function removeProjectDir(located) {
  const dataRoot = path.resolve(located.dataRoot) + path.sep;
  const projectDir = path.resolve(located.projectDir);
  assert.ok(projectDir.startsWith(dataRoot), 'projectDir 不在 dataRoot 下：' + projectDir);
  fs.rmSync(projectDir, { recursive: true, force: true });
}

test('--ensure 之后 runsDir 与 reportsDir 真实存在', () => {
  withTempDir((repoDir) => {
    const { result, located } = ensureIn(repoDir);
    assert.strictEqual(result.status, 0, result.stderr);
    const out = parseStdout(result);
    try {
      assert.ok(fs.statSync(out.runsDir).isDirectory(), 'runsDir 没建出来：' + out.runsDir);
      assert.ok(fs.statSync(out.reportsDir).isDirectory(), 'reportsDir 没建出来：' + out.reportsDir);
    } finally {
      removeProjectDir(located);
    }
  });
});

test('同一条 --ensure 命令再跑一次，退出码仍是 0，输出不变', () => {
  withTempDir((repoDir) => {
    const { result: first, located } = ensureIn(repoDir);
    assert.strictEqual(first.status, 0, first.stderr);
    const out = parseStdout(first);
    try {
      const second = runPaths(['--repo-root', repoDir, '--ensure']);
      assert.strictEqual(second.status, 0, '第二次跑退出码 ' + second.status + '，标准错误：' + second.stderr);
      assert.deepStrictEqual(parseStdout(second), out);
    } finally {
      removeProjectDir(located);
    }
  });
});
