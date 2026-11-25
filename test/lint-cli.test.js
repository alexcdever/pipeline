// lint.js 的命令行：用法错误退 2，识别不了的参数一律退 2（与 tools/paths.js 同一档）。
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { withTempDir, runLint } = require('./helpers');
const { makeLintRepo } = require('./lint-fixture');

test('识别不了的参数：退出码 2，标准错误有 usage:', () => {
  withTempDir((dir) => {
    const { repo } = makeLintRepo(dir);
    const result = runLint(['--repo-root', repo, '--nope'], { dataRoot: path.join(dir, 'data') });
    assert.strictEqual(result.status, 2, '退出码 ' + result.status);
    assert.match(result.stderr, /usage: node tools\/lint\.js/);
    assert.strictEqual(result.stdout.trim(), '', '用法错误时不打印半个 JSON');
  });
});

test('--set 少了值、不是 键=值、或者缺值：都退 2', () => {
  withTempDir((dir) => {
    const { repo } = makeLintRepo(dir);
    const dataRoot = path.join(dir, 'data');
    for (const args of [['--set'], ['--set', 'human_interrupts'], ['--id']]) {
      const result = runLint(['--repo-root', repo, ...args], { dataRoot });
      assert.strictEqual(result.status, 2, args.join(' ') + ' 的退出码是 ' + result.status);
      assert.match(result.stderr, /usage:/);
    }
  });
});

test('--repo-root 不存在：退出码 2，标准错误点名那个路径', () => {
  withTempDir((dir) => {
    const missing = path.join(dir, 'nope');
    const result = runLint(['--repo-root', missing], { dataRoot: path.join(dir, 'data') });
    assert.strictEqual(result.status, 2);
    assert.match(result.stderr, /--repo-root 不存在或不可读/);
  });
});

test('不带 --repo-root 时用当前目录，记录照写', () => {
  withTempDir((dir) => {
    const { repo, branch } = makeLintRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const result = runLint([], { cwd: repo, dataRoot });
    assert.strictEqual(result.status, 0, '标准错误：' + result.stderr);
    assert.strictEqual(JSON.parse(result.stdout).task, branch);
  });
});

test('--base 指向不存在的分支：changedLines 是 null，scope 不过', () => {
  withTempDir((dir) => {
    const { repo } = makeLintRepo(dir);
    const result = runLint(['--repo-root', repo, '--base', 'no-such-branch'], { dataRoot: path.join(dir, 'data') });
    assert.strictEqual(result.status, 1, '没得比就不能放过');
    const record = JSON.parse(result.stdout);
    assert.strictEqual(record.changedLines, null);
    assert.strictEqual(record.sizeBucket, null);
    assert.strictEqual(record.checks.find((c) => c.id === 'scope').ok, false);
  });
});
