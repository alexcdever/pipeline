// 验收标准 2：窗口里有一份 defects_escaped: 2 → 退 1、命中表有「逃逸缺陷」、证据里点名那份记录。
// 与「规则连续违反」的区别：逃逸缺陷是任何 1 次就报，不看连续。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runReport } = require('./helpers');
const { makeReportRepo, reportsDirOf, writeRuns, dayEntries } = require('./report-fixture');

function reportOf(dataRoot, repo) {
  const result = runReport(['--repo-root', repo], { dataRoot });
  const dir = reportsDirOf(dataRoot, repo);
  const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  const text = names.length ? fs.readFileSync(path.join(dir, names[0]), 'utf8') : '';
  return { result, text, names };
}

// 报告的一节：从「## 标题」到下一节之前。
function sectionOf(text, title) {
  const start = text.indexOf('## ' + title);
  assert.notStrictEqual(start, -1, '报告里找不到「## ' + title + '」：\n' + text);
  const next = text.indexOf('\n## ', start + 3);
  return next === -1 ? text.slice(start) : text.slice(start, next);
}

test('一份记录 defects_escaped: 2：退 1，命中表里有「逃逸缺陷」，证据点名那份记录', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const entries = dayEntries(20, { 7: { metrics: { defects_escaped: 2 } } });
    writeRuns(dataRoot, repo, entries);
    const { result, text } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 1, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    const hits = sectionOf(text, '命中要上报的信号');
    assert.match(hits, /逃逸缺陷/, '命中表里没有「逃逸缺陷」：\n' + hits);
    assert.match(hits, new RegExp(entries[7].name), '证据里要点名那份记录：\n' + hits);
  });
});

test('每份 defects_escaped 都是 0 或 null：退 0，命中表里没有逃逸缺陷', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    writeRuns(dataRoot, repo, dayEntries(20, { 3: { metrics: { defects_escaped: 0 } } }));
    const { result, text } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 0, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    assert.doesNotMatch(sectionOf(text, '命中要上报的信号'), /逃逸缺陷/, '不该命中：\n' + text);
  });
});

test('窗口只算最近 20 份：第 21 份（更早）的逃逸缺陷不算进这一轮', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const entries = dayEntries(21, { 0: { metrics: { defects_escaped: 1 } } });
    writeRuns(dataRoot, repo, entries);
    const { result, text } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 0, '窗口是最近 20 份，最早那份不该被算进来；退出码 ' + result.status);
    assert.doesNotMatch(sectionOf(text, '命中要上报的信号'), /逃逸缺陷/, '窗口外的记录被算进来了：\n' + text);
    assert.match(sectionOf(text, '基线状态'), /共 20 份/, '窗口份数不对：\n' + sectionOf(text, '基线状态'));
  });
});

test('多份都有逃逸缺陷：逐份列出，不是只写一个合计', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const entries = dayEntries(6, {
      2: { metrics: { defects_escaped: 1 } },
      4: { metrics: { defects_escaped: 3 } },
    });
    writeRuns(dataRoot, repo, entries);
    const { text } = reportOf(dataRoot, repo);
    const hits = sectionOf(text, '命中要上报的信号');
    for (const i of [2, 4]) {
      assert.match(hits, new RegExp(entries[i].name), '第 ' + i + ' 份没被列出来：\n' + hits);
    }
  });
});
