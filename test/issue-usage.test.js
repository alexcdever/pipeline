// 验收标准 7 与 10：识别不了的参数退 2、标准错误先打 usage 再打原因；
// --repo 缺值同样退 2；--help 不实现（它不是一条被支持的用法）。
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { withTempDir, runIssue } = require('./helpers');
const { hitOf, reportTextOf, makeIssueRepo, writeReportText, issuesDirOf } = require('./issue-fixture');
const fs = require('node:fs');

const USAGE_LINE = 'usage: node tools/issue.js --repo-root <path> [--repo <owner/name>] [--force]';

function runWithArgs(dir, args) {
  const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
  const dataRoot = path.join(dir, 'data');
  writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', { rule_id: 'x' })]));
  return { repo, dataRoot, result: runIssue(['--repo-root', repo, ...args], { dataRoot }) };
}

test('识别不了的参数：退 2，标准错误是 usage 一行加原因一行', () => {
  withTempDir((dir) => {
    const { result } = runWithArgs(dir, ['--bogus']);
    assert.strictEqual(result.status, 2, '退出码 ' + result.status);
    const lines = result.stderr.trim().split('\n');
    assert.strictEqual(lines[0], USAGE_LINE, 'usage 行是：' + lines[0]);
    assert.strictEqual(lines[1], '识别不了的参数：--bogus', '原因行是：' + lines[1]);
    assert.strictEqual(lines.length, 2, '标准错误只该有这两行：' + result.stderr);
    assert.strictEqual(result.stdout, '', '用法错误时标准输出一个字都不该打印');
  });
});

test('--repo 缺值：退 2，原因行点名那个参数', () => {
  withTempDir((dir) => {
    const { result } = runWithArgs(dir, ['--repo']);
    assert.strictEqual(result.status, 2, '退出码 ' + result.status);
    const lines = result.stderr.trim().split('\n');
    assert.strictEqual(lines[0], USAGE_LINE);
    assert.strictEqual(lines[1], '--repo 缺少值', '原因行是：' + lines[1]);
  });
});

test('--repo 后面紧跟另一个参数：也算缺值', () => {
  withTempDir((dir) => {
    const { result } = runWithArgs(dir, ['--repo', '--force']);
    assert.strictEqual(result.status, 2, '退出码 ' + result.status);
    assert.strictEqual(result.stderr.trim().split('\n')[1], '--repo 缺少值');
  });
});

test('--help 不实现：退 2、按识别不了的参数处理', () => {
  withTempDir((dir) => {
    const { result } = runWithArgs(dir, ['--help']);
    assert.strictEqual(result.status, 2, '退出码 ' + result.status);
    assert.strictEqual(result.stderr.trim().split('\n')[1], '识别不了的参数：--help');
  });
});

test('用法错误时一个文件都不写', () => {
  withTempDir((dir) => {
    const { repo, dataRoot, result } = runWithArgs(dir, ['--bogus']);
    assert.strictEqual(result.status, 2);
    assert.strictEqual(fs.existsSync(issuesDirOf(dataRoot, repo)), false, '用法错误时不该建 issues/');
  });
});

test('脚本里没有任何网络调用：不 require node:https、不 fetch、不 spawn gh 或 curl', () => {
  const fsLocal = require('node:fs');
  const source = fsLocal.readFileSync(path.join(__dirname, '..', 'tools', 'issue.js'), 'utf8');
  for (const forbidden of ["node:https", "node:http", "fetch(", "'gh'", "'curl'"]) {
    assert.strictEqual(source.includes(forbidden), false, 'issue.js 里出现了 ' + forbidden);
  }
});
