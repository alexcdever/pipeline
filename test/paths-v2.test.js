// v2.0 存储：所有仓库级状态落在 <git-common-dir>/pipeline/；同一仓库的 worktree 共享，不同 clone 隔离；非 git 报错。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { runPaths, withTempDir, parseStdout, git } = require('./helpers');

function initRepo(dir, msg) {
  fs.mkdirSync(dir, { recursive: true });
  git(['init', '-q'], dir);
  git(['config', 'user.email', 't@example.com'], dir);
  git(['config', 'user.name', 't'], dir);
  fs.writeFileSync(path.join(dir, 'README.md'), (msg || 'x') + '\n');
  git(['add', 'README.md'], dir);
  git(['commit', '-q', '-m', msg || 'init'], dir);
  return dir;
}
function commonDirOf(repo) {
  const raw = git(['rev-parse', '--git-common-dir'], repo).stdout.trim();
  return fs.realpathSync(path.resolve(repo, raw));
}

test('git 仓库：projectDir 就是公共 git 目录下的 pipeline/，CLI 字段齐', () => {
  withTempDir((dir) => {
    const repo = initRepo(path.join(dir, 'repo'));
    const out = parseStdout(runPaths(['--repo-root', repo]));
    assert.strictEqual(out.commonDir, commonDirOf(repo));
    assert.strictEqual(out.projectDir, path.join(commonDirOf(repo), 'pipeline'));
    assert.strictEqual(out.runsDir, path.join(out.projectDir, 'runs'));
    assert.strictEqual(out.reportsDir, path.join(out.projectDir, 'reports'));
    assert.strictEqual(out.baselineFile, path.join(out.projectDir, 'baseline.json'));
    assert.ok(out.cacheDir.startsWith(out.projectDir + path.sep));
  });
});

test('worktree 与主工作树共享同一个 projectDir；不同 clone 互相隔离', () => {
  withTempDir((dir) => {
    const repo = initRepo(path.join(dir, 'repo'));
    const linked = path.join(dir, 'wt');
    git(['worktree', 'add', linked, '-b', 'branch-x'], repo);
    const a = parseStdout(runPaths(['--repo-root', repo]));
    const b = parseStdout(runPaths(['--repo-root', linked]));
    assert.strictEqual(a.projectDir, b.projectDir);
    const clone = path.join(dir, 'clone');
    git(['clone', '-q', repo, clone], dir);
    const c = parseStdout(runPaths(['--repo-root', clone]));
    assert.notStrictEqual(c.projectDir, a.projectDir);
  });
});

test('从目录链接进来算出同一个 projectDir', () => {
  withTempDir((dir) => {
    const repo = initRepo(path.join(dir, 'repo'));
    const link = path.join(dir, 'link');
    fs.symlinkSync(repo, link, 'dir');
    const a = parseStdout(runPaths(['--repo-root', repo]));
    const b = parseStdout(runPaths(['--repo-root', link]));
    assert.strictEqual(a.projectDir, b.projectDir);
  });
});

test('不是 git 仓库：退出码 2，不打印 JSON，不回退用户目录', () => {
  withTempDir((dir) => {
    const r = runPaths(['--repo-root', dir]);
    assert.strictEqual(r.status, 2);
    assert.strictEqual(r.stdout.trim(), '');
    assert.match(r.stderr, /不是 git 仓库/);
  });
});

test('--ensure 在公共 git 目录的 pipeline/ 下建 runs 与 reports，可重复运行', () => {
  withTempDir((dir) => {
    const repo = initRepo(path.join(dir, 'repo'));
    const r = runPaths(['--repo-root', repo, '--ensure']);
    assert.strictEqual(r.status, 0, r.stderr);
    const out = parseStdout(r);
    assert.ok(out.projectDir.startsWith(commonDirOf(repo) + path.sep));
    assert.ok(fs.statSync(out.runsDir).isDirectory());
    assert.ok(fs.statSync(out.reportsDir).isDirectory());
    assert.strictEqual(runPaths(['--repo-root', repo, '--ensure']).status, 0);
  });
});

test('PIPELINE_DATA_ROOT 仅测试覆盖：仍在 override/projects/<hash> 下', () => {
  withTempDir((dir) => {
    const repo = initRepo(path.join(dir, 'repo'));
    const override = path.join(dir, 'data');
    const out = parseStdout(runPaths(['--repo-root', repo], { env: { PIPELINE_DATA_ROOT: override } }));
    assert.strictEqual(out.projectDir.split(path.sep).slice(0, 2).join(path.sep), override.split(path.sep).slice(0, 2).join(path.sep));
    assert.ok(out.projectDir.startsWith(override + path.sep + 'projects' + path.sep));
  });
});
