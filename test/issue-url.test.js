// 验收标准 2：最新报告里有一条命中 → 退 1，标准输出给一行能点开的 GitHub 预填链接；
// title 与 body 都能被 decodeURIComponent 还原，正文里该命中的每个白名单键与值都在。
// 链接是这条标准唯一可观察的产物，所以这一份测试就当「预填链接」整条链路的入口来写。
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { withTempDir, runIssue } = require('./helpers');
const { hitOf, reportTextOf, makeIssueRepo, writeReportText, urlLineOf, paramsOf } = require('./issue-fixture');

// 一条命中的完整字段：白名单里的十二个键，外加一个值为 null 的键（报告里不写它）。
function fieldsOf() {
  return {
    rule_id: 'lint-pipeline-files',
    consecutive_tasks: 3,
    ratio: 1.5,
    skill_version: '0.0.1-fixture',
    doc_hash: '0123456789ab',
    lint_version: '1',
    platform: 'win32',
    shell: 'pwsh',
    model: 'fixture-model',
    size_bucket: '<50',
    other_rule_id: 'scope',
    human_decision: '就按规则改',
    model_null: null,
  };
}

function runOnce(dir, extraArgs) {
  const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
  const dataRoot = path.join(dir, 'data');
  writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', fieldsOf(), '同一项连着三次不合格')]));
  const result = runIssue(['--repo-root', repo, ...(extraArgs || [])], { dataRoot });
  return { repo, dataRoot, result };
}

test('有命中：退 1，标准输出给出一行 GitHub 预填链接', () => {
  withTempDir((dir) => {
    const { result } = runOnce(dir);
    assert.strictEqual(result.status, 1, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    const url = urlLineOf(result.stdout);
    assert.ok(url.startsWith('https://github.com/acme/widgets/issues/new?title='), '链接是：' + url);
  });
});

test('链接里的 title 与 body 都能 decodeURIComponent 还原', () => {
  withTempDir((dir) => {
    const { result } = runOnce(dir);
    const params = paramsOf(urlLineOf(result.stdout));
    assert.strictEqual(params.slug, 'acme/widgets');
    assert.ok(params.title.includes('规则连续违反'), '标题是：' + params.title);
    assert.ok(params.body.length > 0, '正文是空的');
  });
});

test('还原后的正文含该命中每一个白名单键与值，值为 null 的键不写', () => {
  withTempDir((dir) => {
    const { result } = runOnce(dir);
    const fields = fieldsOf();
    const body = paramsOf(urlLineOf(result.stdout)).body;
    for (const [key, value] of Object.entries(fields)) {
      if (value === null) continue;
      assert.ok(body.includes('- ' + key + ': ' + value), '正文里没有「- ' + key + ': ' + value + '」：\n' + body);
    }
    assert.strictEqual(body.includes('model_null'), false, '值为 null 的键不该出现在正文里：\n' + body);
  });
});

test('标题是「[pipeline] <信号>：<rule_id>」的形状', () => {
  withTempDir((dir) => {
    const { result } = runOnce(dir);
    const title = paramsOf(urlLineOf(result.stdout)).title;
    assert.strictEqual(title, '[pipeline] 规则连续违反：lint-pipeline-files');
  });
});

test('正文首行说明这份草稿是人确认后才发的，末行是 fingerprint 注释', () => {
  withTempDir((dir) => {
    const { result } = runOnce(dir);
    const { body } = paramsOf(urlLineOf(result.stdout));
    const lines = body.split('\n');
    assert.strictEqual(lines[0], '这份草稿由 pipeline 的 tools/issue.js 生成，人确认后才发');
    assert.match(lines[lines.length - 1], /^<!-- fingerprint: [0-9a-f]{8} -->$/);
  });
});

test('正文的「## 判据」取自报告「命中要上报的信号」表', () => {
  withTempDir((dir) => {
    const { result } = runOnce(dir);
    const { body } = paramsOf(urlLineOf(result.stdout));
    assert.ok(body.includes('## 判据'), '正文里没有判据一节：\n' + body);
    assert.ok(body.includes('同一项连着三次不合格'), '判据文本没带过来：\n' + body);
  });
});

test('报告里没有命中：退 0，标准输出没有链接', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
    const dataRoot = path.join(dir, 'data');
    writeReportText(dataRoot, repo, reportTextOf([]));
    const result = runIssue(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 0, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    assert.strictEqual(result.stdout.includes('https://github.com/'), false, '标准输出是：' + result.stdout);
  });
});
