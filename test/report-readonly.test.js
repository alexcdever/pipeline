// 验收标准 8：跑一次 report 前后，runs/ 下每个文件的 SHA256 一个都不变。
// report 只读 runs/：它算的是基线，不该顺手改记录（也不该挪走、不该补字段）。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { withTempDir, runReport } = require('./helpers');
const { makeReportRepo, runsDirOf, writeRuns, dayEntries } = require('./report-fixture');

function sha256Of(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// 目录快照：文件名 → 哈希。多一个、少一个、内容变了，比较时都会露出来。
function snapshotOf(dir) {
  const snapshot = {};
  for (const name of fs.readdirSync(dir).sort()) snapshot[name] = sha256Of(path.join(dir, name));
  return snapshot;
}

test('跑一次 report 前后，runs/ 里每个文件的 SHA256 都不变，也没有多出或少掉文件', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const entries = dayEntries(20, { 7: { metrics: { defects_escaped: 2 } } });
    writeRuns(dataRoot, repo, entries);
    const runsDir = runsDirOf(dataRoot, repo);
    const before = snapshotOf(runsDir);

    const result = runReport(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 1, '这一轮该命中逃逸缺陷；退出码 ' + result.status + '\n' + result.stderr);

    assert.deepStrictEqual(snapshotOf(runsDir), before, 'runs/ 被改动了');
  });
});

test('连跑两次 report：runs/ 仍是一个字节都没变（第二次也不该动）', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    writeRuns(dataRoot, repo, dayEntries(6));
    const runsDir = runsDirOf(dataRoot, repo);
    const before = snapshotOf(runsDir);
    runReport(['--repo-root', repo], { dataRoot });
    runReport(['--repo-root', repo], { dataRoot });
    assert.deepStrictEqual(snapshotOf(runsDir), before, '第二次跑动了 runs/');
  });
});
