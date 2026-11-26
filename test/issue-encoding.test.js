// 验收标准 9：正文严格百分号编码。空格是 %20 不是 +，+ # & 各自转义，
// 解码回来必须逐字相等——宽松编码（URLSearchParams）会把空格写成 +，人点开就是另一段文字。
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { withTempDir, runIssue } = require('./helpers');
const { hitOf, reportTextOf, makeIssueRepo, writeReportText, urlLineOf, paramsOf } = require('./issue-fixture');
const { urlOf, titleOf } = require('../tools/issue');

const TRICKY = 'a+b #c & d';

test('值里有 a+b #c & d：各字符按严格规则编码，解码后逐字相等', () => {
  const hit = hitOf('规则连续违反', { rule_id: 'lint-pipeline-files', human_decision: TRICKY });
  const url = urlOf('acme/widgets', hit, 'deadbeef');
  const body = paramsOf(url).body;

  assert.ok(url.includes('a%2Bb%20%23c%20%26%20d'), '编码形状不对：' + url);
  assert.ok(body.includes('- human_decision: ' + TRICKY), '解码后没还原：' + body);
});

test('换行编成 %0A，正文参数里不出现裸换行', () => {
  const hit = hitOf('规则连续违反', { rule_id: 'lint-pipeline-files' }, '连续三次任务都命中这条');
  const url = urlOf('acme/widgets', hit, 'deadbeef');
  const raw = url.slice(url.indexOf('&body=') + '&body='.length);

  assert.strictEqual(raw.includes('\n'), false, '正文参数里有裸换行：' + raw);
  assert.ok(raw.includes('%0A'), '没看到 %0A：' + raw);
});

test('标题参数解码后与 titleOf 相等，且 URL 里没有裸空格', () => {
  const hit = hitOf('规则连续违反', { rule_id: 'lint-pipeline-files' });
  const url = urlOf('acme/widgets', hit, 'deadbeef');

  assert.strictEqual(paramsOf(url).title, titleOf(hit));
  assert.strictEqual(url.includes(' '), false, 'URL 里有裸空格：' + url);
  assert.ok(url.startsWith('https://github.com/acme/widgets/issues/new?title='));
});

test('CLI 打印的那一行同样严格编码', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
    const dataRoot = path.join(dir, 'data');
    writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', { rule_id: 'lint-pipeline-files', human_decision: TRICKY })]));
    const result = runIssue(['--repo-root', repo], { dataRoot });

    const url = urlLineOf(result.stdout);
    assert.ok(url.includes('a%2Bb%20%23c%20%26%20d'), '命令行输出没严格编码：' + url);
    assert.ok(paramsOf(url).body.includes('- human_decision: ' + TRICKY));
  });
});
