// 验收标准 6：仓库 slug 从 origin 远端解析（git@ 与 https 两种写法），取不到就退 2；
// 给了 --repo owner/name 就用它，形式不对退 2。slug 错了，链接就点不开。
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { withTempDir, runIssue } = require('./helpers');
const { hitOf, reportTextOf, makeIssueRepo, writeReportText, urlLineOf, paramsOf } = require('./issue-fixture');

const FIELDS = { rule_id: 'lint-pipeline-files', consecutive_tasks: 3 };

function runWith(dir, remote, extraArgs) {
  const repo = makeIssueRepo(dir, remote);
  const dataRoot = path.join(dir, 'data');
  writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', FIELDS)]));
  return runIssue(['--repo-root', repo, ...(extraArgs || [])], { dataRoot });
}

test('origin 是 git@github.com:owner/repo.git：解析出 owner/repo', () => {
  withTempDir((dir) => {
    const result = runWith(dir, 'git@github.com:acme/widgets.git');
    assert.strictEqual(result.status, 1, '退出码 ' + result.status + '\n标准错误：' + result.stderr);
    assert.strictEqual(paramsOf(urlLineOf(result.stdout)).slug, 'acme/widgets');
  });
});

test('origin 是 https://github.com/owner/repo：解析出 owner/repo', () => {
  withTempDir((dir) => {
    const result = runWith(dir, 'https://github.com/acme/widgets');
    assert.strictEqual(result.status, 1, '退出码 ' + result.status + '\n标准错误：' + result.stderr);
    assert.strictEqual(paramsOf(urlLineOf(result.stdout)).slug, 'acme/widgets');
  });
});

test('origin 是 https://github.com/owner/repo.git：去掉 .git', () => {
  withTempDir((dir) => {
    const result = runWith(dir, 'https://github.com/acme/widgets.git');
    assert.strictEqual(result.status, 1, '退出码 ' + result.status + '\n标准错误：' + result.stderr);
    assert.strictEqual(paramsOf(urlLineOf(result.stdout)).slug, 'acme/widgets');
  });
});

test('没有 origin 远端：退 2，标准错误一行说明取不到', () => {
  withTempDir((dir) => {
    const result = runWith(dir, null);
    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '\n标准错误：' + result.stderr);
    assert.strictEqual(result.stderr.trim().split('\n').length, 1, '标准错误只该有一行：' + result.stderr);
    assert.ok(result.stderr.includes('GitHub'), '标准错误是：' + result.stderr);
    assert.strictEqual(result.stdout, '', '退 2 时标准输出一个字都不该打印：' + result.stdout);
  });
});

test('origin 不是 GitHub 地址（比如本地路径）：同样退 2', () => {
  withTempDir((dir) => {
    const result = runWith(dir, 'D:/Projects/elsewhere/widgets.git');
    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '\n标准错误：' + result.stderr);
    assert.ok(result.stderr.includes('GitHub'), '标准错误是：' + result.stderr);
  });
});

test('给了 --repo owner/name：没有远端也能生成，链接用这个 slug', () => {
  withTempDir((dir) => {
    const result = runWith(dir, null, ['--repo', 'someone/elsewhere']);
    assert.strictEqual(result.status, 1, '退出码 ' + result.status + '\n标准错误：' + result.stderr);
    assert.strictEqual(paramsOf(urlLineOf(result.stdout)).slug, 'someone/elsewhere');
  });
});

test('--repo 与 origin 冲突时以 --repo 为准', () => {
  withTempDir((dir) => {
    const result = runWith(dir, 'git@github.com:acme/widgets.git', ['--repo', 'someone/elsewhere']);
    assert.strictEqual(paramsOf(urlLineOf(result.stdout)).slug, 'someone/elsewhere');
  });
});

test('--repo 不是正好一个斜杠：退 2', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
    const dataRoot = path.join(dir, 'data');
    writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', FIELDS)]));
    for (const bad of ['acme', 'acme/widgets/extra', '/widgets', 'acme/', '']) {
      const result = runIssue(['--repo-root', repo, '--repo', bad], { dataRoot });
      assert.strictEqual(result.status, 2, '--repo ' + JSON.stringify(bad) + ' 该退 2，实际 ' + result.status + '\n' + result.stderr);
      assert.ok(result.stderr.includes('owner/name'), '标准错误是：' + result.stderr);
    }
  });
});
