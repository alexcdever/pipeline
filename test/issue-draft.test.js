// 验收标准 3：一次运行在 <桶>/issues/ 下写一份草稿，含字段清单、fingerprint 与完整链接；
// runs/、reports/、baseline.json 一个字节都不改，被读的那个仓库 git status 仍是空。
// 草稿是这条标准唯一新增的产物，所以「写了什么」与「别的没动」一起验。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runIssue, git } = require('./helpers');
const {
  hitOf, reportTextOf, makeIssueRepo, writeReportText, urlLineOf, paramsOf,
  issuesDirOf, ledgerFileOf, draftNamesOf, snapshotOf,
} = require('./issue-fixture');
const { bucketDirOf, runsDirOf, reportsDirOf } = require('./report-fixture');

function fieldsOf(overrides) {
  return Object.assign({
    rule_id: 'lint-pipeline-files',
    consecutive_tasks: 3,
    platform: 'win32',
    human_decision: '就按规则改',
  }, overrides || {});
}

// 桶里先摆好别的东西：一份 run 记录、一份旧报告、一份基线。跑完一个字节都不该变。
function seedBucket(dataRoot, repo) {
  const runsDir = runsDirOf(dataRoot, repo);
  fs.mkdirSync(runsDir, { recursive: true });
  fs.writeFileSync(path.join(runsDir, '20251231-120000-old-task.json'), '{"schema":1}\n');
  fs.writeFileSync(path.join(bucketDirOf(dataRoot, repo), 'baseline.json'), '{"schema":1,"metrics":{}}\n');
  writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', fieldsOf(), '同一项连着三次不合格')]), '20251231-120000.md');
  writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', fieldsOf(), '同一项连着三次不合格')]), '20260101-120000.md');
}

test('一次运行写一份草稿：文件名是 <yyyyMMdd-HHmmss>-<n>.md，n 从 1 起', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
    const dataRoot = path.join(dir, 'data');
    writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', fieldsOf())]));
    const result = runIssue(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 1, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    const names = draftNamesOf(dataRoot, repo);
    assert.strictEqual(names.length, 1, 'issues/ 下是：' + names.join('、'));
    assert.match(names[0], /^\d{8}-\d{6}-1\.md$/, '文件名是：' + names[0]);
  });
});

test('草稿里有字段清单、fingerprint 与完整链接', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
    const dataRoot = path.join(dir, 'data');
    writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', fieldsOf(), '同一项连着三次不合格')]));
    const result = runIssue(['--repo-root', repo], { dataRoot });
    const url = urlLineOf(result.stdout);
    const text = fs.readFileSync(path.join(issuesDirOf(dataRoot, repo), draftNamesOf(dataRoot, repo)[0]), 'utf8');
    for (const [key, value] of Object.entries(fieldsOf())) {
      assert.ok(text.includes('- ' + key + ': ' + value), '草稿里没有「- ' + key + ': ' + value + '」：\n' + text);
    }
    assert.ok(text.includes(url), '草稿里没有完整链接：\n' + text);
    const fingerprint = /<!-- fingerprint: ([0-9a-f]{8}) -->/.exec(paramsOf(url).body);
    assert.ok(fingerprint, '正文里没有 fingerprint 注释');
    assert.ok(text.includes(fingerprint[1]), '草稿里没有 fingerprint ' + fingerprint[1] + '：\n' + text);
  });
});

test('runs/、reports/、baseline.json 一个字节都不改', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
    const dataRoot = path.join(dir, 'data');
    seedBucket(dataRoot, repo);
    const dirs = [runsDirOf(dataRoot, repo), reportsDirOf(dataRoot, repo), bucketDirOf(dataRoot, repo)];
    const before = snapshotOf(dirs);
    const result = runIssue(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 1, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    const after = snapshotOf(dirs);
    // 桶根目录下多出来的 issues/ 与 issues.json 是这条标准要的产物，别的不许动。
    delete after[ledgerFileOf(dataRoot, repo)];
    assert.deepStrictEqual(after, before, '桶里有文件被改了');
  });
});

test('被读的那个仓库 git status --short 仍是空', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
    const dataRoot = path.join(dir, 'data');
    writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', fieldsOf())]));
    const result = runIssue(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 1, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    assert.strictEqual(git(['status', '--short'], repo).stdout, '', '仓库里多出东西了');
  });
});

test('一条命中的字段块里值为 null 的键不写进草稿', () => {
  withTempDir((dir) => {
    const repo = makeIssueRepo(dir, 'git@github.com:acme/widgets.git');
    const dataRoot = path.join(dir, 'data');
    writeReportText(dataRoot, repo, reportTextOf([hitOf('规则连续违反', fieldsOf({ model: null }))]));
    const result = runIssue(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 1, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    const text = fs.readFileSync(path.join(issuesDirOf(dataRoot, repo), draftNamesOf(dataRoot, repo)[0]), 'utf8');
    assert.strictEqual(text.includes('model'), false, '值为 null 的键不该写进草稿：\n' + text);
  });
});
