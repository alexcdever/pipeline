// 验收标准 6：审查者误报率 = 窗口内合计分子 ÷ 合计分母，> 30% 才命中。
// 40%（4/10）命中；30%（3/10）不命中——「大于 30%」不含 30%。
// 分母是 0 或没有 → 这个率算不出来：不命中，但要进「判不了」，别让人以为「看过没问题」。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runReport } = require('./helpers');
const { makeReportRepo, reportsDirOf, writeRuns, dayEntries } = require('./report-fixture');

function reportOf(dataRoot, repo) {
  const result = runReport(['--repo-root', repo], { dataRoot });
  const dir = reportsDirOf(dataRoot, repo);
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
  const text = names.length ? fs.readFileSync(path.join(dir, names[names.length - 1]), 'utf8') : '';
  return { result, text, names };
}

function sectionOf(text, title) {
  const start = text.indexOf('## ' + title);
  assert.notStrictEqual(start, -1, '报告里找不到「## ' + title + '」：\n' + text);
  const next = text.indexOf('\n## ', start + 3);
  return next === -1 ? text.slice(start) : text.slice(start, next);
}

// 20 份记录凑够窗口，其中第 7 份是「这一轮审查」：给了结论条数与其中的误报条数。
function reviewEntries(falsePositives, findings) {
  return dayEntries(20, {
    7: { metrics: { reviewer_findings: findings, reviewer_false_positives: falsePositives } },
    8: { metrics: { reviewer_findings: 0, reviewer_false_positives: 0 } },
  });
}

test('reviewer_findings 10、reviewer_false_positives 4（40%）：退 1、命中「审查者误报」', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    writeRuns(dataRoot, repo, reviewEntries(4, 10));
    const { result, text } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 1, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    const hits = sectionOf(text, '命中要上报的信号');
    assert.match(hits, /审查者误报/, '命中表里没有「审查者误报」：\n' + hits);
    assert.match(hits, /消耗人类开发者注意力/, '归因指向不对：\n' + hits);
  });
});

test('把误报改成 3（30%）：退 0、不命中——「大于 30%」不含 30%', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    writeRuns(dataRoot, repo, reviewEntries(3, 10));
    const { result, text } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 0, '30% 不大于 30%，不该命中；退出码 ' + result.status + '\n' + text);
    assert.doesNotMatch(sectionOf(text, '命中要上报的信号'), /审查者误报/, '30% 被当成了超过 30%：\n' + text);
  });
});

test('分母是 0（这一轮审查没给结论条数）：不命中，但写进「判不了」', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    writeRuns(dataRoot, repo, reviewEntries(2, 0));
    const { result, text } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 0, '算不出率不该命中；退出码 ' + result.status + '\n' + text);
    assert.doesNotMatch(sectionOf(text, '命中要上报的信号'), /审查者误报/, '分母是 0 却判了：\n' + text);
    const unjudgeable = sectionOf(text, '判不了的信号');
    assert.match(unjudgeable, /审查者误报/, '分母算不出来要进「判不了」：\n' + unjudgeable);
    assert.match(unjudgeable, /reviewer_findings/, '「判不了」里要说清缺的是哪个数：\n' + unjudgeable);
  });
});

test('分母整个缺（记录里没有 reviewer_findings 这个数）：同样不命中、进「判不了」', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    writeRuns(dataRoot, repo, dayEntries(20, { 7: { metrics: { reviewer_false_positives: 5 } } }));
    const { result, text } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 0, '缺分母不该命中；退出码 ' + result.status + '\n' + text);
    assert.match(sectionOf(text, '判不了的信号'), /审查者误报/, '缺分母也要进「判不了」：\n' + text);
  });
});
