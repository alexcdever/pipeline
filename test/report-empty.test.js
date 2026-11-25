// 验收标准 1：桶里没有 runs/（或里面没有 .json）时 report 退 2、标准错误恰好一行、不写文件。
// 「没有记录」和「记录坏了」是同一档：今天没法判，不是「没有命中」——所以是 2 不是 0。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runReport } = require('./helpers');
const { makeReportRepo, runsDirOf, reportsDirOf, bucketDirOf } = require('./report-fixture');

function reportOn(dir, repo) {
  const dataRoot = path.join(dir, 'data');
  const result = runReport(['--repo-root', repo], { dataRoot });
  return { dataRoot, result };
}

test('桶里没有 runs/ 目录：退 2、标准错误恰好一行、reports/ 下一个文件都不多', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const { dataRoot, result } = reportOn(dir, repo);
    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    assert.strictEqual(result.stderr.trim(), '还没有记录，先跑一次 lint', '标准错误是：' + JSON.stringify(result.stderr));
    assert.strictEqual(result.stderr.trim().split('\n').length, 1, '标准错误只该有一行：' + result.stderr);
    assert.strictEqual(result.stdout, '', '退 2 时标准输出一个字都不该打印：' + result.stdout);
    assert.strictEqual(fs.existsSync(reportsDirOf(dataRoot, repo)), false, 'reports/ 不该被建出来');
    assert.strictEqual(fs.existsSync(bucketDirOf(dataRoot, repo)), false, '桶目录也不该被建出来');
  });
});

test('runs/ 存在但是空的：退 2、同一句话、不写文件', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    fs.mkdirSync(runsDirOf(dataRoot, repo), { recursive: true });
    const result = runReport(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    assert.strictEqual(result.stderr.trim(), '还没有记录，先跑一次 lint');
    assert.strictEqual(fs.existsSync(reportsDirOf(dataRoot, repo)), false, 'reports/ 不该被建出来');
  });
});

test('runs/ 里只有非 .json 文件：也算没有记录，退 2', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const runsDir = runsDirOf(dataRoot, repo);
    fs.mkdirSync(runsDir, { recursive: true });
    fs.writeFileSync(path.join(runsDir, '20260101-120000-task.txt'), '不是记录');
    fs.writeFileSync(path.join(runsDir, 'README'), '也不是记录');
    const result = runReport(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    assert.strictEqual(result.stderr.trim(), '还没有记录，先跑一次 lint');
    assert.strictEqual(fs.existsSync(reportsDirOf(dataRoot, repo)), false, 'reports/ 不该被建出来');
  });
});

test('识别不了的参数：退 2、标准错误先打 usage 再打原因、标准输出空', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const result = reportOn(dir, repo).result;
    assert.strictEqual(result.status, 2, '退出码 ' + result.status);
    // 上面那条已经验过原因行；这条换一个不认识的参数再验一遍 usage。
    const bad = runReport(['--repo-root', repo, '--set', 'rework=1'], { dataRoot: path.join(dir, 'data') });
    assert.strictEqual(bad.status, 2, '--set 不该被认：退出码 ' + bad.status);
    const lines = bad.stderr.trim().split('\n');
    assert.strictEqual(lines[0], 'usage: node tools/report.js --repo-root <path>', 'usage 行是：' + lines[0]);
    assert.strictEqual(lines[1], '识别不了的参数：--set', '原因行是：' + lines[1]);
    assert.strictEqual(lines.length, 2, '标准错误只该有这两行：' + bad.stderr);
    assert.strictEqual(bad.stdout, '', '用法错误时标准输出一个字都不该打印');
  });
});
