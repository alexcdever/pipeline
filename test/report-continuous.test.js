// 验收标准 3 / 3b：「规则连续违反」与「困惑」。
// 3：最近三份记录的 checks 里同一项都是 ok:false → 命中；把中间那份改成 ok:true → 不命中。
// 3b：最近三份 self_decidable_questions 都 ≥1 → 命中；把最早那份改成 0 → 不命中。
// 两条都是「最近 3 份」——不是窗口内任意 3 份：夹在中间的 ok:true 必须打断连续性。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runReport } = require('./helpers');
const { makeReportRepo, reportsDirOf, record, writeRuns, isoAt, nameOf } = require('./report-fixture');

function reportOf(dataRoot, repo) {
  const result = runReport(['--repo-root', repo], { dataRoot });
  const dir = reportsDirOf(dataRoot, repo);
  const names = fs.readdirSync(dir).sort();
  const text = fs.readFileSync(path.join(dir, names[names.length - 1]), 'utf8');
  return { result, text };
}

function sectionOf(text, title) {
  const start = text.indexOf('## ' + title);
  assert.notStrictEqual(start, -1, '报告里找不到「## ' + title + '」：\n' + text);
  const next = text.indexOf('\n## ', start + 3);
  return next === -1 ? text.slice(start) : text.slice(start, next);
}

// 一份 checks 里只有 pipeline-files 那项，ok 由参数定。
function checks(pipelineOk) {
  return [
    { id: 'pipeline-files', ok: pipelineOk, detail: pipelineOk ? '.pipeline/ 四文件齐且非空' : '.pipeline/ 下缺 task.md' },
    { id: 'scope', ok: true, detail: '相对 main 没有范围外的改动' },
  ];
}

test('最近三份同一项都 ok:false：退 1、命中「规则连续违反」并点名那一项', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const entries = [];
    for (let i = 0; i < 5; i++) {
      entries.push({ name: nameOf(i), record: record({ finishedAt: isoAt(i), checks: checks(i >= 2 ? false : true) }) });
    }
    writeRuns(dataRoot, repo, entries);
    const { result, text } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 1, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    const hits = sectionOf(text, '命中要上报的信号');
    assert.match(hits, /规则连续违反/, '命中表里没有「规则连续违反」：\n' + hits);
    assert.match(hits, /pipeline-files/, '没点名是哪一项规则：\n' + hits);
    assert.match(hits, /规则不可执行 \/ 文档自相矛盾/, '归因指向不对：\n' + hits);
  });
});

test('把中间那份改成 ok:true：退 0、没有「规则连续违反」那一行', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const entries = [];
    for (let i = 0; i < 5; i++) {
      entries.push({ name: nameOf(i), record: record({ finishedAt: isoAt(i), checks: checks(i >= 2 ? false : true) }) });
    }
    // 最近三份是第 3、4、5 份；把中间那份（第 4 份，索引 3）改成过。
    entries[3].record.checks = checks(true);
    writeRuns(dataRoot, repo, entries);
    const { result, text } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 0, '连续性被打断就不该命中；退出码 ' + result.status);
    assert.doesNotMatch(sectionOf(text, '命中要上报的信号'), /规则连续违反/, '不该命中：\n' + text);
  });
});

test('最近三份里有一份缺这一项：不命中（缺项不算连续违反）', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const entries = [];
    for (let i = 0; i < 4; i++) {
      entries.push({ name: nameOf(i), record: record({ finishedAt: isoAt(i), checks: checks(false) }) });
    }
    // 最近那份的 checks 里没有 pipeline-files 这一项。
    entries[3].record.checks = [{ id: 'scope', ok: false, detail: '范围外的改动 1 个' }];
    writeRuns(dataRoot, repo, entries);
    const { result, text } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 0, '缺项不该算连续违反；退出码 ' + result.status);
    assert.doesNotMatch(sectionOf(text, '命中要上报的信号'), /规则连续违反/, '缺项被算成了连续违反：\n' + text);
  });
});

test('最近三份 self_decidable_questions 都是 1：退 1、命中「困惑」并注明退让口径', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const entries = [];
    for (let i = 0; i < 4; i++) {
      entries.push({ name: nameOf(i), record: record({ finishedAt: isoAt(i), metrics: { self_decidable_questions: i >= 1 ? 1 : 0 } }) });
    }
    writeRuns(dataRoot, repo, entries);
    const { result, text } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 1, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    const hits = sectionOf(text, '命中要上报的信号');
    assert.match(hits, /困惑/, '命中表里没有「困惑」：\n' + hits);
    assert.match(hits, /契约缺判据/, '归因指向不对：\n' + hits);
    assert.match(text, /连续 3 个任务/, '报告里要注明「按连续 3 个任务」这个退让：\n' + text);
  });
});

test('把最早那份的 self_decidable_questions 改成 0：退 0、没有「困惑」那一行', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const entries = [];
    for (let i = 0; i < 4; i++) {
      entries.push({ name: nameOf(i), record: record({ finishedAt: isoAt(i), metrics: { self_decidable_questions: 1 } }) });
    }
    // 最近三份是索引 1、2、3；把最早那份（索引 1）改成 0。
    entries[1].record.metrics.self_decidable_questions = 0;
    writeRuns(dataRoot, repo, entries);
    const { result, text } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 0, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    assert.doesNotMatch(sectionOf(text, '命中要上报的信号'), /困惑/, '不该命中：\n' + text);
  });
});

test('最近三份里有 null：不命中（没数不等于 0，也不等于「有」）', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const entries = [];
    for (let i = 0; i < 4; i++) {
      entries.push({ name: nameOf(i), record: record({ finishedAt: isoAt(i), metrics: { self_decidable_questions: 1 } }) });
    }
    entries[3].record.metrics.self_decidable_questions = null;
    writeRuns(dataRoot, repo, entries);
    const { result, text } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 0, '缺数不该算命中；退出码 ' + result.status);
    assert.doesNotMatch(sectionOf(text, '命中要上报的信号'), /困惑/, '缺数被算成了命中：\n' + text);
  });
});
