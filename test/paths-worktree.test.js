// 验收标准 1、3：同一个仓库的所有 worktree 共用一个桶。
// 桶按主工作树根算，不按传进来的路径算——否则 worktree 里写的、主工作树里读的会是两份数据。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {
  repoRoot, runPaths, withTempDir, parseStdout, git, mainWorktreeRootOf, hashOfRealPath,
} = require('./helpers');

// 在临时目录里建一个仓库和一个它的 worktree，返回两个路径。
function repoWithWorktree(dir) {
  const main = path.join(dir, 'main');
  const linked = path.join(dir, 'linked');
  fs.mkdirSync(main);
  git(['init'], main);
  fs.writeFileSync(path.join(main, 'README.md'), '# 临时仓库\n');
  git(['add', 'README.md'], main);
  git(['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false',
    'commit', '-m', '第一次提交'], main);
  git(['worktree', 'add', linked, '-b', 'linked-branch'], main);
  return { main, linked };
}

test('临时仓库与它的 worktree 算出同一个 bucket', () => {
  withTempDir((dir) => {
    const { main, linked } = repoWithWorktree(dir);
    const fromMain = parseStdout(runPaths(['--repo-root', main]));
    const fromLinked = parseStdout(runPaths(['--repo-root', linked]));
    assert.strictEqual(fromLinked.bucket, fromMain.bucket,
      'worktree 的桶与主工作树不同：' + fromLinked.bucket + ' vs ' + fromMain.bucket);
  });
});

test('临时仓库与它的 worktree 算出同一个 projectDir，且桶按主工作树根算', () => {
  withTempDir((dir) => {
    const { main, linked } = repoWithWorktree(dir);
    const fromMain = parseStdout(runPaths(['--repo-root', main]));
    const fromLinked = parseStdout(runPaths(['--repo-root', linked]));
    assert.strictEqual(fromLinked.projectDir, fromMain.projectDir);
    assert.strictEqual(fromMain.bucket, hashOfRealPath(main));
  });
});

test('本仓库这个 worktree 的 bucket 与主工作树相同', () => {
  const mainRoot = mainWorktreeRootOf(repoRoot);
  const here = parseStdout(runPaths(['--repo-root', repoRoot]));
  const fromMain = parseStdout(runPaths(['--repo-root', mainRoot]));
  assert.strictEqual(here.bucket, fromMain.bucket,
    'worktree 的桶与主工作树不同：' + here.bucket + ' vs ' + fromMain.bucket);
  assert.strictEqual(here.projectDir, fromMain.projectDir);
  assert.strictEqual(fromMain.bucket, hashOfRealPath(mainRoot));
});
