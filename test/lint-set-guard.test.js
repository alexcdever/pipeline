// 缺陷 A：--set 只能补记指标，不能改记录里的结论；值只认十进制数字；坏记录一行报错退 2。
// 每条都先跑一次 lint 造出真记录，再看「记录有没有变」「变没变对」。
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

// 造一份「不合格」的记录再拿它试：verdict 是 checks-failed、checks 里躺着 false。
// 光有一份 ok 的记录试不出「洗成假的」——洗的方向得从坏到好。
function lintBrokenRepo(dir) {
  const { repo } = makeLintRepo(dir);
  fs.rmSync(path.join(repo, '.pipeline', 'reviewer.md'));
  const dataRoot = path.join(dir, 'data');
  const result = runLint(['--repo-root', repo], { dataRoot });
  assert.strictEqual(result.status, 1, '这份夹具本来就该不合格，实际退出码 ' + result.status);
  const runsDir = runsDirOf(dataRoot);
  const [name] = fs.readdirSync(runsDir);
  const file = path.join(runsDir, name);
  return { repo, dataRoot, runsDir, file, name, before: fs.readFileSync(file, 'utf8') };
}

test('--set 改结论键（verdict/checks/schema）：退 2，记录一个字节都没变', () => {
  for (const key of ['verdict', 'checks', 'schema']) {
    withTempDir((dir) => {
      const { repo, dataRoot, file, before } = lintBrokenRepo(dir);
      const value = { verdict: 'ok', checks: '[]', schema: '99' }[key];
      const result = runLint(['--repo-root', repo, '--set', key + '=' + value], { dataRoot });
      assert.strictEqual(result.status, 2, key + ' 的退出码是 ' + result.status + '，标准错误：' + result.stderr);
      assert.match(result.stderr, new RegExp('--set 只认指标键：' + key), '标准错误要点名那个键：' + result.stderr);
      assert.strictEqual(result.stdout.trim(), '', key + ' 被拒时不该打印半个记录');
      assert.strictEqual(fs.readFileSync(file, 'utf8'), before, key + ' 被拒了，记录却变了');
    });
  }
});

test('--set 改 metrics / foo 这类键名：退 2，记录一个字节都没变', () => {
  for (const key of ['metrics', 'foo']) {
    withTempDir((dir) => {
      const { repo, dataRoot, file, before } = lintBrokenRepo(dir);
      const result = runLint(['--repo-root', repo, '--set', key + '=x'], { dataRoot });
      assert.strictEqual(result.status, 2, key + ' 的退出码是 ' + result.status);
      assert.match(result.stderr, new RegExp('--set 只认指标键：' + key), '标准错误要点名那个键：' + result.stderr);
      assert.strictEqual(fs.readFileSync(file, 'utf8'), before, key + ' 被拒了，记录却变了');
    });
  }
});

test('一批里混进一个不认识的键：整批都挡在写盘之前，认得的那个也不许写', () => {
  withTempDir((dir) => {
    const { repo, dataRoot, file, before } = lintBrokenRepo(dir);
    const result = runLint(['--repo-root', repo, '--set', 'rework=1', '--set', 'verdict=ok'], { dataRoot });
    assert.strictEqual(result.status, 2);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), before, '先写了一部分才报错');
  });
});

test('--set 的值只认十进制数字：1e3、0x10、空格包围、Infinity 都按字符串原样存', () => {
  for (const [value, expected] of [['1e3', '1e3'], ['0x10', '0x10'], [' 3 ', ' 3 '], ['Infinity', 'Infinity']]) {
    withTempDir((dir) => {
      const { repo } = makeLintRepo(dir);
      const dataRoot = path.join(dir, 'data');
      assert.strictEqual(runLint(['--repo-root', repo], { dataRoot }).status, 0);
      const runsDir = runsDirOf(dataRoot);
      const result = runLint(['--repo-root', repo, '--set', 'rework=' + value], { dataRoot });
      assert.strictEqual(result.status, 0, result.stderr);
      const [name] = fs.readdirSync(runsDir);
      const record = JSON.parse(fs.readFileSync(path.join(runsDir, name), 'utf8'));
      assert.strictEqual(record.metrics.rework, expected, '值 ' + JSON.stringify(value) + ' 被解析成了 ' + JSON.stringify(record.metrics.rework));
      assert.strictEqual(typeof record.metrics.rework, 'string');
    });
  }
});

test('--set 的值是十进制数字时仍是数字，空串按空串存', () => {
  withTempDir((dir) => {
    const { repo } = makeLintRepo(dir);
    const dataRoot = path.join(dir, 'data');
    assert.strictEqual(runLint(['--repo-root', repo], { dataRoot }).status, 0);
    const runsDir = runsDirOf(dataRoot);
    for (const [key, value, expected] of [['rework', '-5', -5], ['defects_caught', '2.5', 2.5], ['reviewer_false_positives', '', '']]) {
      assert.strictEqual(runLint(['--repo-root', repo, '--set', key + '=' + value], { dataRoot }).status, 0);
      const [name] = fs.readdirSync(runsDir);
      const record = JSON.parse(fs.readFileSync(path.join(runsDir, name), 'utf8'));
      assert.strictEqual(record.metrics[key], expected, key + '=' + JSON.stringify(value) + ' 存成了 ' + JSON.stringify(record.metrics[key]));
    }
  });
});

test('最新那份记录不是合法 JSON：退 2，标准错误一行点名文件，不抛栈', () => {
  withTempDir((dir) => {
    const { repo } = makeLintRepo(dir);
    const dataRoot = path.join(dir, 'data');
    assert.strictEqual(runLint(['--repo-root', repo], { dataRoot }).status, 0);
    const runsDir = runsDirOf(dataRoot);
    // 字典序最后那份才是 --set 会读的那份。
    const broken = '99991231-235959-broken.json';
    fs.writeFileSync(path.join(runsDir, broken), '{ 这不是 JSON');
    const result = runLint(['--repo-root', repo, '--set', 'rework=1'], { dataRoot });
    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    assert.match(result.stderr, /记录不是合法 JSON/);
    assert.match(result.stderr, /99991231-235959-broken\.json/, '标准错误要点名那个文件：' + result.stderr);
    assert.doesNotMatch(result.stderr, /\n\s+at /, '不该吐栈：' + result.stderr);
    assert.strictEqual(result.stderr.trim().split('\n').length, 1, '标准错误只该有一行：' + result.stderr);
  });
});
