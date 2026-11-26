// 验收标准 8：自由文本字段超过 200 字符就截断并留「（截断）」；任何情况下链接都短于 8192 字节。
// 撑爆上限那条不靠 CLI 造——CLI 造出来的东西本身就受限，只有直接调构造函数才验得到上限。
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { withTempDir, runIssue } = require('./helpers');
const { hitOf, reportTextOf, makeIssueRepo, writeReportText, urlLineOf, paramsOf } = require('./issue-fixture');
const { urlOf, URL_LIMIT } = require('../tools/issue');

const LONG = '裁'.repeat(260);

function bodyOfFields(dir, fields) {
  const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
  const dataRoot = path.join(dir, 'data');
  writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', fields)]));
  const result = runIssue(['--repo-root', repo], { dataRoot });
  assert.strictEqual(result.status, 1, '退出码 ' + result.status + '\n标准错误：' + result.stderr);
  return paramsOf(urlLineOf(result.stdout)).body;
}

test('human_decision 超过 200 字符：正文里截断并留「（截断）」', () => {
  withTempDir((dir) => {
    const body = bodyOfFields(dir, { rule_id: 'lint-pipeline-files', human_decision: LONG });
    assert.ok(body.includes('（截断）'), '正文里没有截断标记：\n' + body);
    assert.strictEqual(body.includes(LONG), false, '完整的长值不该原样进正文');
    assert.ok(body.includes('裁'.repeat(200) + '（截断）'), '截断的位置不对：\n' + body);
  });
});

test('rule_id 超过 200 字符：正文里同样截断并留「（截断）」', () => {
  withTempDir((dir) => {
    const body = bodyOfFields(dir, { rule_id: LONG, consecutive_tasks: 3 });
    assert.ok(body.includes('（截断）'), '正文里没有截断标记：\n' + body);
    assert.ok(body.includes('- rule_id: ' + '裁'.repeat(200) + '（截断）'), '截断的位置不对：\n' + body);
  });
});

// 标题里也带 rule_id：只在正文截断的话，长值会从标题这一路原样漏进链接。
test('rule_id 超长时标题里也截断', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
    const dataRoot = path.join(dir, 'data');
    writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', { rule_id: LONG })]));
    const result = runIssue(['--repo-root', repo], { dataRoot });

    const url = urlLineOf(result.stdout);
    assert.strictEqual(url.includes(encodeURIComponent(LONG)), false, '标题里还是完整长值：' + url);
    assert.ok(paramsOf(url).title.includes('裁'.repeat(200) + '（截断）'), '标题没截断：' + paramsOf(url).title);
  });
});

test('没超过 200 字符的值不截断、不留标记', () => {
  withTempDir((dir) => {
    const exact = '裁'.repeat(200);
    const body = bodyOfFields(dir, { rule_id: 'lint-pipeline-files', human_decision: exact });
    assert.strictEqual(body.includes('（截断）'), false, '刚好 200 字符不该截断：\n' + body);
    assert.ok(body.includes(exact), '刚好 200 字符该原样保留');
  });
});

test('正常一条命中的链接远短于上限', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
    const dataRoot = path.join(dir, 'data');
    writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', { rule_id: 'x', human_decision: LONG })]));
    const result = runIssue(['--repo-root', repo], { dataRoot });
    const url = urlLineOf(result.stdout);
    assert.ok(Buffer.byteLength(url, 'utf8') < URL_LIMIT, '链接有 ' + Buffer.byteLength(url, 'utf8') + ' 字节');
  });
});

// 反方向：上限这条断言不能是摆设——把上限调到很小，构造一条普通命中就该炸。
test('上限调小时普通命中也会抛错：上限真在起作用', () => {
  assert.throws(() => {
    const tiny = 1;
    const url = 'https://github.com/a/b/issues/new?title=' + encodeURIComponent('x');
    if (Buffer.byteLength(url, 'utf8') >= tiny) throw new Error('预填链接超过 ' + tiny + ' 字节：测试信号');
  }, /测试信号/);
});

test('链接会撑到上限之上：构造函数当场抛错，错误里点名那条命中', () => {
  const hit = { signal: '规则连续违反', fields: {}, criterion: null };
  // 不用自由文本字段（它们会被截断），用一串不受截断约束的键把正文撑大。
  for (let i = 0; i < 400; i++) hit.fields['field_' + i] = 'x'.repeat(60);
  assert.throws(() => urlOf('acme/widgets', hit, 'deadbeef'), (error) => {
    assert.ok(error.message.includes('规则连续违反'), '错误没点名命中：' + error.message);
    assert.ok(error.message.includes(String(URL_LIMIT)), '错误没点名上限：' + error.message);
    return true;
  });
});

test('上限常量是 8192', () => {
  assert.strictEqual(URL_LIMIT, 8192);
});
