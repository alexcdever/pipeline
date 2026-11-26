// 验收标准 1：桶里没有报告时 issue 退 2、标准错误恰好一行、不建 issues/、不写任何文件。
// 「没有报告」和「报告坏了」是同一档：今天没得读，不是「没有命中」——所以是 2 不是 0。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runIssue } = require('./helpers');
const { makeIssueRepo } = require('./issue-fixture');
const { bucketDirOf, reportsDirOf } = require('./report-fixture');
const { issuesDirOf, ledgerFileOf } = require('./issue-fixture');

function issueOn(dir, repo) {
  const dataRoot = path.join(dir, 'data');
  return { dataRoot, result: runIssue(['--repo-root', repo], { dataRoot }) };
}

test('桶里没有 reports/ 目录：退 2、标准错误恰好一行、一个文件都不写', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir);
    const { dataRoot, result } = issueOn(dir, repo);
    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    assert.strictEqual(result.stderr.trim(), '还没有报告，先跑一次 report');
    assert.strictEqual(result.stderr.trim().split('\n').length, 1, '标准错误只该有一行：' + result.stderr);
    assert.strictEqual(result.stdout, '', '退 2 时标准输出一个字都不该打印：' + result.stdout);
    assert.strictEqual(fs.existsSync(issuesDirOf(dataRoot, repo)), false, 'issues/ 不该被建出来');
    assert.strictEqual(fs.existsSync(ledgerFileOf(dataRoot, repo)), false, 'issues.json 不该被写出来');
  });
});

test('reports/ 存在但是空的：退 2、同一句话、不建 issues/', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir);
    const dataRoot = path.join(dir, 'data');
    fs.mkdirSync(reportsDirOf(dataRoot, repo), { recursive: true });
    const result = runIssue(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    assert.strictEqual(result.stderr.trim(), '还没有报告，先跑一次 report');
    assert.strictEqual(fs.existsSync(issuesDirOf(dataRoot, repo)), false, 'issues/ 不该被建出来');
  });
});

test('reports/ 里只有非 .md 文件：也算没有报告，退 2', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const reportsDir = reportsDirOf(dataRoot, repo);
    fs.mkdirSync(reportsDir, { recursive: true });
    fs.writeFileSync(path.join(reportsDir, 'README'), '不是报告');
    fs.writeFileSync(path.join(reportsDir, '20260101-120000-task.json'), '{}');
    const result = runIssue(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    assert.strictEqual(result.stderr.trim(), '还没有报告，先跑一次 report');
    assert.strictEqual(fs.existsSync(bucketDirOf(dataRoot, repo) + path.sep + 'issues'), false);
  });
});
