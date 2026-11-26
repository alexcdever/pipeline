// 验收标准 4：同一条命令紧接着再跑一次 → 退 0、说这些命中已经生成过、不新增草稿、
// issues.json 里的 createdAt 不变；加 --force 再跑 → 退 1、新增草稿。
// 去重跨报告生效：换了报告但字段一模一样，还是同一条命中。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runIssue } = require('./helpers');
const {
  hitOf, reportTextOf, makeIssueRepo, writeReportText, draftNamesOf, readLedger, ledgerFileOf,
} = require('./issue-fixture');

const FIELDS = { rule_id: 'lint-pipeline-files', consecutive_tasks: 3, platform: 'win32' };

function setUp(dir, reportName) {
  const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
  const dataRoot = path.join(dir, 'data');
  writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', FIELDS, '同一项连着三次不合格')]), reportName || '20260101-120000.md');
  return { repo, dataRoot };
}

test('紧接着再跑一次：退 0，标准输出说已经生成过并带 fingerprint', () => {
  withTempDir((dir) => {
    const { repo, dataRoot } = setUp(dir);
    const first = runIssue(['--repo-root', repo], { dataRoot });
    assert.strictEqual(first.status, 1, '第一次该生成草稿：退出码 ' + first.status + '\n' + first.stderr);
    const second = runIssue(['--repo-root', repo], { dataRoot });
    assert.strictEqual(second.status, 0, '第二次该退 0：退出码 ' + second.status + '\n' + second.stderr);
    const fingerprint = readLedger(dataRoot, repo).items[0].fingerprint;
    assert.ok(second.stdout.includes('已经生成过'), '标准输出是：' + second.stdout);
    assert.ok(second.stdout.includes(fingerprint), '标准输出里没有 fingerprint ' + fingerprint + '：' + second.stdout);
  });
});

test('再跑一次不新增草稿，issues.json 里的 createdAt 不变', () => {
  withTempDir((dir) => {
    const { repo, dataRoot } = setUp(dir);
    runIssue(['--repo-root', repo], { dataRoot });
    const before = readLedger(dataRoot, repo);
    const namesBefore = draftNamesOf(dataRoot, repo);
    runIssue(['--repo-root', repo], { dataRoot });
    const after = readLedger(dataRoot, repo);
    assert.deepStrictEqual(draftNamesOf(dataRoot, repo), namesBefore, '第二次又写了草稿');
    assert.deepStrictEqual(after.items.map((item) => item.createdAt), before.items.map((item) => item.createdAt));
  });
});

test('换了报告但字段一模一样：还是同一条命中，不重复生成', () => {
  withTempDir((dir) => {
    const { repo, dataRoot } = setUp(dir);
    runIssue(['--repo-root', repo], { dataRoot });
    const namesBefore = draftNamesOf(dataRoot, repo);
    // 新报告的文件名更晚，字段块与信号一字不差——指纹相同。
    writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', FIELDS, '同一项连着三次不合格')]), '20260102-120000.md');
    const again = runIssue(['--repo-root', repo], { dataRoot });
    assert.strictEqual(again.status, 0, '退出码 ' + again.status + '\n' + again.stderr);
    assert.deepStrictEqual(draftNamesOf(dataRoot, repo), namesBefore, '同一条命中又生成了一份草稿');
  });
});

test('加 --force：退 1、新增一份草稿、记账多一条', () => {
  withTempDir((dir) => {
    const { repo, dataRoot } = setUp(dir);
    runIssue(['--repo-root', repo], { dataRoot });
    const before = draftNamesOf(dataRoot, repo).length;
    const forced = runIssue(['--repo-root', repo, '--force'], { dataRoot });
    assert.strictEqual(forced.status, 1, '退出码 ' + forced.status + '\n' + forced.stderr);
    assert.strictEqual(draftNamesOf(dataRoot, repo).length, before + 1, '--force 没有新增草稿');
    assert.strictEqual(readLedger(dataRoot, repo).items.length, 2, '--force 该追加一条记账');
  });
});

test('issues.json 记的是指纹、信号、来源报告与草稿路径', () => {
  withTempDir((dir) => {
    const { repo, dataRoot } = setUp(dir);
    runIssue(['--repo-root', repo], { dataRoot });
    const ledger = readLedger(dataRoot, repo);
    assert.strictEqual(ledger.schema, 1, 'schema 是：' + ledger.schema);
    const [item] = ledger.items;
    assert.match(item.fingerprint, /^[0-9a-f]{8}$/, 'fingerprint 是：' + item.fingerprint);
    assert.strictEqual(item.signal, '规则连续违反');
    assert.ok(String(item.report).includes('20260101-120000.md'), 'report 是：' + item.report);
    assert.ok(fs.existsSync(String(item.draft)), '记账里的草稿路径指不到文件：' + item.draft);
    assert.ok(path.dirname(String(item.draft)) === path.resolve(path.dirname(String(item.draft))), 'draft 该是绝对路径：' + item.draft);
    assert.ok(!Number.isNaN(Date.parse(item.createdAt)), 'createdAt 是：' + item.createdAt);
  });
});

test('issues.json 不是合法 JSON：退 2、标准错误一行点名文件、不覆盖', () => {
  withTempDir((dir) => {
    const { repo, dataRoot } = setUp(dir);
    const file = ledgerFileOf(dataRoot, repo);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{ 坏掉的');
    const result = runIssue(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '\n' + result.stderr);
    assert.strictEqual(result.stderr.trim().split('\n').length, 1, '标准错误只该有一行：' + result.stderr);
    assert.ok(result.stderr.includes('issues.json'), '标准错误没点名文件：' + result.stderr);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '{ 坏掉的', '坏掉的记账被覆盖了');
  });
});
