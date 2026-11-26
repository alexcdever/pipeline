// 验收标准 5：报告某条命中的字段块出现白名单外的键 → 退 2、标准错误点名那个键与那条命中的信号，
// 一份草稿都不写。白名单是 EVAL.md「上报内容白名单」，代码、路径、prompt 不能从这个口子漏出去。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runIssue } = require('./helpers');
const { hitOf, reportTextOf, makeIssueRepo, writeReportText, issuesDirOf, ledgerFileOf } = require('./issue-fixture');

// 写死一份，不从实现里 import：实现把白名单改宽了，这条测试得红。
const WHITELIST = [
  'rule_id', 'consecutive_tasks', 'ratio', 'skill_version', 'doc_hash', 'lint_version',
  'platform', 'shell', 'model', 'size_bucket', 'other_rule_id', 'human_decision',
];

function runWithFields(dir, hits) {
  const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
  const dataRoot = path.join(dir, 'data');
  writeReportText(dataRoot, repo, reportTextOf(hits));
  return { repo, dataRoot, result: runIssue(['--repo-root', repo], { dataRoot }) };
}

test('白名单外的键：退 2，标准错误点名那个键', () => {
  withTempDir((dir) => {
    const { result } = runWithFields(dir, [hitOf('规则连续违反', { rule_id: 'x', file_path: 'C:/secret/a.js' })]);
    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '\n标准错误：' + result.stderr);
    assert.ok(result.stderr.includes('file_path'), '标准错误没点名那个键：' + result.stderr);
  });
});

test('标准错误同时点名那条命中的信号', () => {
  withTempDir((dir) => {
    const { result } = runWithFields(dir, [hitOf('规则连续违反', { rule_id: 'x', file_path: 'C:/secret/a.js' })]);
    assert.ok(result.stderr.includes('规则连续违反'), '标准错误没点名信号：' + result.stderr);
  });
});

test('一条命中越界就一份草稿都不写：前面那条合法的也不写', () => {
  withTempDir((dir) => {
    const hits = [
      hitOf('规则连续违反', { rule_id: 'lint-pipeline-files', consecutive_tasks: 3 }),
      hitOf('逃逸缺陷', { rule_id: 'defects_escaped', prompt: '把 prompt 抄进去' }),
    ];
    const { repo, dataRoot, result } = runWithFields(dir, hits);
    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '\n标准错误：' + result.stderr);
    assert.strictEqual(fs.existsSync(issuesDirOf(dataRoot, repo)), false, '越界时不该建 issues/');
    assert.strictEqual(fs.existsSync(ledgerFileOf(dataRoot, repo)), false, '越界时不该写记账');
    assert.strictEqual(result.stdout, '', '越界时标准输出一个字都不该打印：' + result.stdout);
  });
});

test('白名单里的十二个键全给一遍：正常生成，退 1', () => {
  withTempDir((dir) => {
    const fields = {};
    for (const key of WHITELIST) fields[key] = 'v-' + key;
    const { result } = runWithFields(dir, [hitOf('规则连续违反', fields)]);
    assert.strictEqual(result.status, 1, '退出码 ' + result.status + '\n标准错误：' + result.stderr);
  });
});
