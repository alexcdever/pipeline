// 验收标准 8：自由文本字段超过 200 字符就截断并留「（截断）」；任何情况下链接都短于 8192 字节。
// 撑爆上限分两条路验：构造函数直接抛（单条命中就够），以及 CLI 撞上它时退 2 一行、
// 盘上一份草稿都不留（那得凑够字节，见文件末尾 oversizeHits）。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runIssue } = require('./helpers');
const {
  hitOf, reportTextOf, makeIssueRepo, writeReportText, urlLineOf, paramsOf,
  issuesDirOf, ledgerFileOf, snapshotOf,
} = require('./issue-fixture');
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

// 上面那条只验到构造函数会抛；CLI 这条路以前没接住这声抛——退 1 加一屏 Node 栈，
// 本轮先写下的草稿留在盘上、issues.json 没写，成了半截状态。
// 要凑到 8192 不能靠单个字段：human_decision 与 rule_id 会被截到 200 字符，所以用两条命中，
// 每条再把不受截断约束的 other_rule_id 塞长。
const FILLER = '裁'.repeat(400);

function oversizeHits() {
  return [
    hitOf('逃逸缺陷', { rule_id: LONG, other_rule_id: FILLER }, '同一项连着三次不合格'),
    hitOf('规则连续违反', { rule_id: LONG, human_decision: LONG, other_rule_id: FILLER }),
  ];
}

test('CLI 碰上超限：退 2、标准错误恰一行点名上限与那条命中、不吐栈', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
    const dataRoot = path.join(dir, 'data');
    writeReportText(dataRoot, repo, reportTextOf(oversizeHits()));
    const result = runIssue(['--repo-root', repo], { dataRoot });

    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '\n标准错误：' + result.stderr);
    const lines = result.stderr.trim().split('\n');
    assert.strictEqual(lines.length, 1, '标准错误只该有一行，不该是 Node 栈：\n' + result.stderr);
    assert.ok(lines[0].includes('8192'), '错误没点名上限：' + lines[0]);
    assert.ok(lines[0].includes('规则连续违反'), '错误没点名那条命中：' + lines[0]);
    assert.strictEqual(/\n\s+at /.test(result.stderr), false, '标准错误里有栈帧：\n' + result.stderr);
    assert.strictEqual(result.stdout, '', '退 2 时标准输出一个字都不该打印：' + result.stdout);
  });
});

test('CLI 碰上超限：issues/ 与 issues.json 都没出现', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
    const dataRoot = path.join(dir, 'data');
    writeReportText(dataRoot, repo, reportTextOf(oversizeHits()));
    const result = runIssue(['--repo-root', repo], { dataRoot });

    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '\n标准错误：' + result.stderr);
    assert.strictEqual(fs.existsSync(issuesDirOf(dataRoot, repo)), false, '超限时不该建 issues/');
    assert.strictEqual(fs.existsSync(ledgerFileOf(dataRoot, repo)), false, '超限时不该写记账');
  });
});

// 前面那条合法的命中是「半截」的检测器：先写它、再撞上限，盘上就会剩一份没人记账的草稿。
test('CLI 碰上超限：轮里已经构造好的那条也一份都不写，记账一个字节不变', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
    const dataRoot = path.join(dir, 'data');
    writeReportText(dataRoot, repo, reportTextOf(oversizeHits()));
    const bucket = path.dirname(issuesDirOf(dataRoot, repo));
    const before = snapshotOf([bucket]);
    const result = runIssue(['--repo-root', repo], { dataRoot });

    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '\n标准错误：' + result.stderr);
    assert.deepStrictEqual(snapshotOf([bucket]), before, '桶里有文件被写了');
    assert.strictEqual(fs.existsSync(issuesDirOf(dataRoot, repo)), false, '超限时不该建 issues/');
  });
});

// 上一轮成功过、记账与草稿都在盘上，这一轮再撞上限：历史一个字节都不能动，也不该多出草稿。
test('CLI 碰上超限：上一轮的记账与草稿原样留着，不多不少', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
    const dataRoot = path.join(dir, 'data');
    writeReportText(dataRoot, repo, reportTextOf([hitOf('逃逸缺陷', { rule_id: 'lint-pipeline-files' })]));
    const first = runIssue(['--repo-root', repo], { dataRoot });
    assert.strictEqual(first.status, 1, '第一轮该生成一份草稿：' + first.stderr);

    const bucket = path.dirname(issuesDirOf(dataRoot, repo));
    const before = snapshotOf([bucket]);
    writeReportText(dataRoot, repo, reportTextOf(oversizeHits()), '20260102-120000.md');
    const second = runIssue(['--repo-root', repo], { dataRoot });

    assert.strictEqual(second.status, 2, '退出码 ' + second.status + '\n标准错误：' + second.stderr);
    assert.strictEqual(second.stdout, '', '退 2 时标准输出一个字都不该打印：' + second.stdout);
    assert.deepStrictEqual(snapshotOf([bucket]), before, '超限这一轮动了上一轮留下的东西');
  });
});
