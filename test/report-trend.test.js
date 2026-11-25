// 验收标准 4 / 5：趋势基线与「主上下文超支」。
// 4：跨度 ≥14 天、main_context_peak_tokens 中位数 1000 → 1600 命中；改成 1500 不命中（严格大于 1.5 倍）。
// 5：同样峰值 1600，但跨度只有 3 天 → 退 0、写「趋势基线未启用，还差 11 天」、不做超支判定。
// 顺带钉住基线文件：baseline.json 的形状与「偶数个样本取算术平均」。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runReport } = require('./helpers');
const { makeReportRepo, reportsDirOf, bucketDirOf, record, writeRuns, isoAt, nameOf } = require('./report-fixture');

function reportOf(dataRoot, repo) {
  const result = runReport(['--repo-root', repo], { dataRoot });
  const dir = reportsDirOf(dataRoot, repo);
  const names = fs.readdirSync(dir).sort();
  const text = fs.readFileSync(path.join(dir, names[names.length - 1]), 'utf8');
  const baselineFile = path.join(bucketDirOf(dataRoot, repo), 'baseline.json');
  const baseline = fs.existsSync(baselineFile) ? JSON.parse(fs.readFileSync(baselineFile, 'utf8')) : null;
  return { result, text, baseline, names };
}

function sectionOf(text, title) {
  const start = text.indexOf('## ' + title);
  assert.notStrictEqual(start, -1, '报告里找不到「## ' + title + '」：\n' + text);
  const next = text.indexOf('\n## ', start + 3);
  return next === -1 ? text.slice(start) : text.slice(start, next);
}

// 6 份记录、每 3 天一份：跨度 15 天，够 14 天。峰值给 5 个 1000，第 4 份给顶值。
function peakEntries(peak) {
  const entries = [];
  for (let i = 0; i < 6; i++) {
    const value = i === 3 ? peak : 1000;
    entries.push({ name: nameOf(i * 3), record: record({ finishedAt: isoAt(i * 3), metrics: { main_context_peak_tokens: value } }) });
  }
  return entries;
}

test('跨度 15 天、中位数 1000、某份 1600：退 1、命中「主上下文超支」并点名那份', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const entries = peakEntries(1600);
    writeRuns(dataRoot, repo, entries);
    const { result, text, baseline } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 1, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    const hits = sectionOf(text, '命中要上报的信号');
    assert.match(hits, /主上下文超支/, '命中表里没有「主上下文超支」：\n' + hits);
    assert.match(hits, new RegExp(entries[3].name), '证据里要点名那份记录：\n' + hits);
    assert.match(hits, /技能自身开销/, '归因指向不对：\n' + hits);
    assert.strictEqual(baseline.metrics.main_context_peak_tokens.median, 1000, '基线里的中位数是 ' + JSON.stringify(baseline.metrics));
    assert.strictEqual(baseline.trendBaseline.enabled, true, '跨度 15 天该启用：' + JSON.stringify(baseline.trendBaseline));
    assert.strictEqual(baseline.trendBaseline.reason, '已启用');
  });
});

test('同一组记录把 1600 改成 1500：退 0、不命中（阈值是严格大于 1.5 倍）', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    writeRuns(dataRoot, repo, peakEntries(1500));
    const { result, text } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 0, '1500 不大于 1500，不该命中；退出码 ' + result.status + '\n' + text);
    assert.doesNotMatch(sectionOf(text, '命中要上报的信号'), /主上下文超支/, '1500 被当成了超支：\n' + text);
  });
});

test('峰值 1600 但跨度只有 3 天：退 0、写「趋势基线未启用，还差 11 天」、不做超支判定', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const entries = [];
    // 6 份、每 0.6 天一份：跨度 3 天，离 14 天差 11 天。不够 14 天，但样本有 6 个。
    for (let i = 0; i < 6; i++) {
      entries.push({
        name: nameOf(0, i),
        record: record({ finishedAt: isoAt(0, i * 0.6 * 24 * 60), metrics: { main_context_peak_tokens: i === 3 ? 1600 : 1000 } }),
      });
    }
    writeRuns(dataRoot, repo, entries);
    const { result, text, baseline } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 0, '趋势基线没启用就不该判超支；退出码 ' + result.status + '\n' + text);
    assert.match(text, /趋势基线未启用，还差 11 天/, '报告里要写清还差几天：\n' + text);
    assert.doesNotMatch(sectionOf(text, '命中要上报的信号'), /主上下文超支/, '没启用却判了超支：\n' + text);
    assert.strictEqual(baseline.trendBaseline.enabled, false);
    assert.match(baseline.trendBaseline.reason, /还差 11 天（跨度 3 天）/, '原因格式不对：' + baseline.trendBaseline.reason);
  });
});

// 界面上「跑满两周」是 ≥14 天：正好 14 天算攒够。差一天就退一层。
test('跨度正好 14 天：趋势基线已启用，1600 照命中（「攒满两周」含第 14 天）', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    // 0、3、6、9、12、14 天：跨度正好 14 天，6 个样本，中位数 1000。
    const offsets = [0, 3, 6, 9, 12, 14];
    const entries = offsets.map((offset, i) => ({
      name: nameOf(offset),
      record: record({ finishedAt: isoAt(offset), metrics: { main_context_peak_tokens: i === 3 ? 1600 : 1000 } }),
    }));
    writeRuns(dataRoot, repo, entries);
    const { result, text, baseline } = reportOf(dataRoot, repo);
    assert.strictEqual(baseline.trendBaseline.enabled, true, '正好 14 天该算攒够：' + JSON.stringify(baseline.trendBaseline));
    assert.strictEqual(result.status, 1, '攒够了却没判超支；退出码 ' + result.status + '\n' + text);
    assert.match(sectionOf(text, '命中要上报的信号'), /主上下文超支/, '14 天该判超支：\n' + text);
  });
});

test('跨度 13 天：还差 1 天，不判超支', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const offsets = [0, 3, 6, 9, 11, 13];
    const entries = offsets.map((offset, i) => ({
      name: nameOf(offset),
      record: record({ finishedAt: isoAt(offset), metrics: { main_context_peak_tokens: i === 3 ? 1600 : 1000 } }),
    }));
    writeRuns(dataRoot, repo, entries);
    const { result, text, baseline } = reportOf(dataRoot, repo);
    assert.strictEqual(baseline.trendBaseline.enabled, false, '13 天还不够两周：' + JSON.stringify(baseline.trendBaseline));
    assert.match(baseline.trendBaseline.reason, /还差 1 天（跨度 13 天）/, '原因格式不对：' + baseline.trendBaseline.reason);
    assert.strictEqual(result.status, 0, '攒不够就不该判；退出码 ' + result.status + '\n' + text);
  });
});

test('中位数：偶数个样本取中间两个的算术平均（.5 也照写）', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    // 4 个样本不够 5 个 → null；补到 6 个：400 600 800 1000 1200 1400 → 中位数 900。
    const values = [400, 600, 800, 1000, 1200, 1400];
    const entries = values.map((value, i) => ({
      name: nameOf(i * 3),
      record: record({ finishedAt: isoAt(i * 3), metrics: { main_context_peak_tokens: value } }),
    }));
    writeRuns(dataRoot, repo, entries);
    const { baseline } = reportOf(dataRoot, repo);
    assert.strictEqual(baseline.metrics.main_context_peak_tokens.median, 900,
      '偶数个样本的中位数是 ' + JSON.stringify(baseline.metrics.main_context_peak_tokens));
    assert.strictEqual(baseline.metrics.main_context_peak_tokens.samples, 6);
  });
});

test('样本少于 5 个：中位数是 null，基线文件里写 null、报告里写「样本不足」', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const entries = [0, 1, 2, 3].map((i) => ({
      name: nameOf(i * 5),
      record: record({ finishedAt: isoAt(i * 5), metrics: { main_context_peak_tokens: 1000 + i } }),
    }));
    writeRuns(dataRoot, repo, entries);
    const { text, baseline } = reportOf(dataRoot, repo);
    assert.strictEqual(baseline.metrics.main_context_peak_tokens.median, null, '样本只有 4 个，中位数该是 null');
    assert.strictEqual(baseline.metrics.main_context_peak_tokens.samples, 4);
    assert.match(sectionOf(text, '基线状态'), /样本不足/, '报告里该写「样本不足」：\n' + sectionOf(text, '基线状态'));
  });
});

test('baseline.json 的形状：schema、window、十个指标键、trendBaseline；每次跑都重写', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    writeRuns(dataRoot, repo, peakEntries(1600));
    const first = reportOf(dataRoot, repo);
    const baseline = first.baseline;
    assert.strictEqual(baseline.schema, 1);
    assert.match(baseline.updatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    assert.strictEqual(baseline.window.records, 20, '窗口大小是 20：' + JSON.stringify(baseline.window));
    assert.strictEqual(baseline.window.from, isoAt(0));
    assert.strictEqual(baseline.window.to, isoAt(15));
    const { METRIC_KEYS } = require(path.join(__dirname, '..', 'tools', 'lint.js'));
    assert.deepStrictEqual(Object.keys(baseline.metrics), METRIC_KEYS, '基线里的指标键要与 METRIC_KEYS 同名同序');
    for (const key of METRIC_KEYS) {
      assert.ok('median' in baseline.metrics[key] && 'samples' in baseline.metrics[key], key + ' 缺 median/samples');
    }
    // 第二次跑：重写，时间戳变了、内容仍是一份。
    const second = reportOf(dataRoot, repo);
    assert.notStrictEqual(second.baseline.updatedAt, baseline.updatedAt, 'baseline.json 该每次重写');
    assert.strictEqual(second.names.length, 2, '报告新写不覆盖：两份报告该都在，实际 ' + second.names.join('、'));
  });
});
