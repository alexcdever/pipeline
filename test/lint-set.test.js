// 验收标准 3：--set 只改 runs/ 里字典序最后那份记录，改完重算 pending；还没有记录时退 2。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runLint } = require('./helpers');
const { makeLintRepo } = require('./lint-fixture');

function runsDirOf(dataRoot) {
  const [bucket] = fs.readdirSync(path.join(dataRoot, 'projects'));
  return path.join(dataRoot, 'projects', bucket, 'runs');
}

function readRecord(runsDir, name) {
  return JSON.parse(fs.readFileSync(path.join(runsDir, name), 'utf8'));
}

// 先跑一次 lint 造出记录，再按需要跑 --set。
function lintThenSet(dir, sets, options) {
  const { repo } = makeLintRepo(dir);
  const dataRoot = path.join(dir, 'data');
  const first = runLint(['--repo-root', repo], { dataRoot });
  assert.strictEqual(first.status, 0, first.stderr);
  const result = runLint(['--repo-root', repo, ...sets], { dataRoot, ...(options || {}) });
  return { repo, dataRoot, runsDir: runsDirOf(dataRoot), result };
}

test('--set human_interrupts=2：值变成数字 2，pending 里不再有它', () => {
  withTempDir((dir) => {
    const { runsDir, result } = lintThenSet(dir, ['--set', 'human_interrupts=2']);
    assert.strictEqual(result.status, 0, '标准错误：' + result.stderr);
    const names = fs.readdirSync(runsDir);
    assert.strictEqual(names.length, 1, '--set 不该新写记录，实际 ' + names.length + ' 份');
    const record = readRecord(runsDir, names[0]);
    assert.strictEqual(record.metrics.human_interrupts, 2);
    assert.strictEqual(typeof record.metrics.human_interrupts, 'number', '值应当按数字解析');
    assert.ok(!record.pending.includes('human_interrupts'), 'pending 里还有它：' + record.pending);
    assert.strictEqual(record.pending.length, 9);
  });
});

test('--set 连跑两次改不同的键：pending 逐次缩小', () => {
  withTempDir((dir) => {
    const { repo, dataRoot, runsDir } = (() => {
      const made = makeLintRepo(dir);
      const dataRoot = path.join(dir, 'data');
      assert.strictEqual(runLint(['--repo-root', made.repo], { dataRoot }).status, 0);
      return { repo: made.repo, dataRoot, runsDir: runsDirOf(dataRoot) };
    })();
    assert.strictEqual(runLint(['--repo-root', repo, '--set', 'rework=1'], { dataRoot }).status, 0);
    assert.strictEqual(runLint(['--repo-root', repo, '--set', 'defects_caught=3'], { dataRoot }).status, 0);
    const [name] = fs.readdirSync(runsDir);
    const record = readRecord(runsDir, name);
    assert.strictEqual(record.metrics.rework, 1);
    assert.strictEqual(record.metrics.defects_caught, 3);
    assert.strictEqual(record.pending.length, 8);
  });
});

test('--set 解析不了的值按字符串存，同样从 pending 里移走', () => {
  withTempDir((dir) => {
    const { runsDir } = lintThenSet(dir, ['--set', 'human_interrupts=两次']);
    const [name] = fs.readdirSync(runsDir);
    const record = readRecord(runsDir, name);
    assert.strictEqual(record.metrics.human_interrupts, '两次');
    assert.ok(!record.pending.includes('human_interrupts'));
  });
});

test('runs/ 空的时候 --set 退 2，标准错误说「还没有记录，先跑一次 lint」', () => {
  withTempDir((dir) => {
    const { repo } = makeLintRepo(dir);
    const result = runLint(['--repo-root', repo, '--set', 'human_interrupts=2'], { dataRoot: path.join(dir, 'data') });
    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    assert.match(result.stderr, /还没有记录，先跑一次 lint/);
    assert.strictEqual(result.stdout.trim(), '', '用法错误时不打印半个 JSON');
  });
});

test('记录多份时 --set 只改文件名最后那份，旧的不动', () => {
  withTempDir((dir) => {
    const { repo } = makeLintRepo(dir);
    const dataRoot = path.join(dir, 'data');
    assert.strictEqual(runLint(['--repo-root', repo], { dataRoot }).status, 0);
    const runsDir = runsDirOf(dataRoot);
    // 手工造一份时间更早的记录：字典序在前，--set 不该碰它。
    const older = '20000101-000000-' + path.basename(repo) + '.json';
    const stale = { schema: 1, task: 'older', metrics: { human_interrupts: null }, pending: ['human_interrupts'] };
    fs.writeFileSync(path.join(runsDir, older), JSON.stringify(stale));
    assert.strictEqual(runLint(['--repo-root', repo, '--set', 'human_interrupts=5'], { dataRoot }).status, 0);
    assert.deepStrictEqual(readRecord(runsDir, older), stale, '旧记录被改了');
    const newest = fs.readdirSync(runsDir).sort().filter((n) => n !== older).pop();
    assert.strictEqual(readRecord(runsDir, newest).metrics.human_interrupts, 5);
  });
});

test('--set 同时传两个键：一次调用都改掉', () => {
  withTempDir((dir) => {
    const { runsDir } = lintThenSet(dir, ['--set', 'rework=1', '--set', 'defects_escaped=0']);
    const record = readRecord(runsDir, fs.readdirSync(runsDir)[0]);
    assert.strictEqual(record.metrics.rework, 1);
    assert.strictEqual(record.metrics.defects_escaped, 0);
    assert.ok(!record.pending.includes('rework') && !record.pending.includes('defects_escaped'));
  });
});
