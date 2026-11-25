// 验收标准 7：坏 JSON 退 2 一行点名；缺 schema / finishedAt 解析不出的记录不进判定，
// 列进报告「不完整记录」一节，并且打断「规则连续违反」的连续性。
// 两种坏的性质不同：JSON 坏了是「读不动」，字段缺了是「读得动但那一轮说不清」——前者退 2，后者只管列出来。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runReport } = require('./helpers');
const { makeReportRepo, runsDirOf, reportsDirOf, record, writeRuns, isoAt } = require('./report-fixture');

// 报告文本：目录里新写出来的那份（新写不覆盖，所以只会有一份）。
function reportTextOf(dataRoot, repo) {
  const dir = reportsDirOf(dataRoot, repo);
  const names = fs.readdirSync(dir);
  assert.strictEqual(names.length, 1, 'reports/ 里该只有一份报告，实际 ' + names.join('、'));
  return { name: names[0], text: fs.readFileSync(path.join(dir, names[0]), 'utf8') };
}

function sectionOf(text, title) {
  const pattern = new RegExp('^## ' + title + '[ \\t]*$[\\s\\S]*?(?=^## |(?![\\s\\S]))', 'm');
  const m = pattern.exec(text);
  assert.ok(m, '报告里找不到「## ' + title + '」一节：\n' + text);
  return m[0];
}

test('runs/ 里有一份坏 JSON：退 2、标准错误一行点名那个文件、不吐栈', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    writeRuns(dataRoot, repo, [{ name: '20260101-120000-task.json', record: record({ finishedAt: isoAt(0) }) }]);
    const broken = '20260102-120000-broken.json';
    fs.writeFileSync(path.join(runsDirOf(dataRoot, repo), broken), '{ 这不是 JSON');
    const result = runReport(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 2, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    assert.match(result.stderr, new RegExp(broken), '标准错误要点名那个文件：' + result.stderr);
    assert.doesNotMatch(result.stderr, /\n\s+at /, '不该吐栈：' + result.stderr);
    assert.strictEqual(result.stderr.trim().split('\n').length, 1, '标准错误只该有一行：' + result.stderr);
    assert.strictEqual(result.stdout, '', '退 2 时标准输出一个字都不该打印');
    assert.strictEqual(fs.existsSync(reportsDirOf(dataRoot, repo)), false, '坏记录时不该写报告');
  });
});

test('缺 schema 的记录：不进任何判定，列在报告「不完整记录」一节，不改变退出码', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const brokenName = '20260103-120000-no-schema.json';
    const entries = [
      { name: '20260101-120000-a.json', record: record({ finishedAt: isoAt(0) }) },
      { name: '20260102-120000-b.json', record: record({ finishedAt: isoAt(1) }) },
      { name: brokenName, record: record({ finishedAt: isoAt(2), extra: { schema: undefined } }) },
      { name: '20260104-120000-c.json', record: record({ finishedAt: isoAt(3) }) },
    ];
    writeRuns(dataRoot, repo, entries);
    const result = runReport(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 0, '不完整记录不改变退出码；实际 ' + result.status + '，标准错误：' + result.stderr);
    const { text } = reportTextOf(dataRoot, repo);
    const section = sectionOf(text, '不完整记录');
    assert.match(section, new RegExp(brokenName), '「不完整记录」一节要点名那份：' + section);
    // 它不参与判定：结论是「没有命中」，窗口里只有 3 份。
    assert.match(sectionOf(text, '结论'), /没有命中/, '不完整记录不该让判定命中：' + text);
  });
});

test('finishedAt 解析不出日期的记录也进「不完整记录」', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const bad = '20260103-120000-bad-time.json';
    writeRuns(dataRoot, repo, [
      { name: '20260101-120000-a.json', record: record({ finishedAt: isoAt(0) }) },
      { name: bad, record: record({ finishedAt: '这不是时间' }) },
    ]);
    const result = runReport(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 0, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    const { text } = reportTextOf(dataRoot, repo);
    assert.match(sectionOf(text, '不完整记录'), new RegExp(bad), '「不完整记录」没点名那份坏时间的记录：' + text);
  });
});

test('不完整记录打断「规则连续违反」的连续性：夹在中间那份说不清，就不判', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const badChecks = [{ id: 'pipeline-files', ok: false, detail: '.pipeline/ 缺 task.md' }];
    writeRuns(dataRoot, repo, [
      { name: '20260101-120000-a.json', record: record({ finishedAt: isoAt(0), checks: badChecks }) },
      { name: '20260102-120000-b.json', record: record({ finishedAt: isoAt(1), extra: { schema: undefined } }) },
      { name: '20260103-120000-c.json', record: record({ finishedAt: isoAt(2), checks: badChecks }) },
      { name: '20260104-120000-d.json', record: record({ finishedAt: isoAt(3), checks: badChecks }) },
    ]);
    const result = runReport(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 0, '连续性被打断就不该命中；退出码 ' + result.status + '，报告没写成：' + result.stderr);
    const { text } = reportTextOf(dataRoot, repo);
    assert.doesNotMatch(sectionOf(text, '命中要上报的信号'), /规则连续违反/, '中间那份不完整，却判成了连续违反：' + text);
  });
});
