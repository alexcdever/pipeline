#!/usr/bin/env node
// report —— 从 runs/ 的逐任务记录算滚动基线、照 EVAL.md「上报判定」判该上报的信号，写一份待审草稿。只做确定性动作。
// 用法: node tools/report.js --repo-root <path>
// 退出码: 0 没命中要上报的信号 / 1 有命中 / 2 用法错误、没有记录、或记录坏了
// 报告落在 require('./paths').projectDir(repoRoot)/reports/ 下，新写不覆盖；runs/ 只读。
const fs = require('node:fs');
const path = require('node:path');
const paths = require('./paths');
const { METRIC_KEYS } = require('./lint');

const USAGE = 'usage: node tools/report.js --repo-root <path>';

const WINDOW_SIZE = 20;

// 钉住的阈值，改一处就要有一条能变红的测试盯它。
const CONTINUOUS_COUNT = 3;
const MIN_SAMPLES = 5;
const TREND_MIN_DAYS = 14;
const OVERRUN_FACTOR = 1.5;
const FALSE_POSITIVE_LIMIT = 0.3;
const DAY_MS = 24 * 60 * 60 * 1000;

// 上报内容白名单（EVAL.md「上报内容白名单」）：报告的「上报字段」一节只能有这些键。
const REPORT_KEYS = [
  'rule_id', 'consecutive_tasks', 'ratio', 'skill_version', 'doc_hash', 'lint_version',
  'platform', 'shell', 'model', 'size_bucket', 'other_rule_id', 'human_decision',
];

// 只认 --repo-root；别的写法一律按用法错误处理。
function parseArgs(argv) {
  const opts = { repoRoot: null };
  const valued = new Map([['--repo-root', 'repoRoot']]);
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    const field = valued.get(token);
    if (!field) return { error: '识别不了的参数：' + token };
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) return { error: token + ' 缺少值' };
    opts[field] = value;
    i++;
  }
  return { opts };
}

function runsDirOf(repoRoot) {
  return path.join(paths.projectDir(repoRoot), 'runs');
}

function runFilesOf(dir) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter((name) => name.endsWith('.json')).sort();
}

// 记录是后面跨任务判断用的：读不动就点名哪个文件、退 2，别吐一段栈让人以为脚本自己崩了。
// 报错必须是一行：JSON.parse 的消息里可能带换行与输入片段，压成一行才不会看着像栈。
function readRecords(runsDir, names) {
  const entries = [];
  for (const name of names) {
    const file = path.join(runsDir, name);
    try {
      entries.push({ name, record: JSON.parse(fs.readFileSync(file, 'utf8')) });
    } catch (error) {
      const reason = String(error && error.message ? error.message : error).replace(/\s*\r?\n\s*/g, ' ');
      console.error('记录不是合法 JSON：' + file + '（' + reason + '）');
      process.exit(2);
    }
  }
  return entries;
}

// 不完整记录：读得动，但那一轮说不清（schema 不是数字、finishedAt 解析不出日期）。
// 它不参与任何判定、列进「不完整记录」一节，并占着时间线上的位置——连续性判据到此为止。
function incompleteReasonOf(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return '记录不是一个对象';
  if (typeof record.schema !== 'number') return 'schema 不是数字';
  if (Number.isNaN(Date.parse(record.finishedAt))) return 'finishedAt 解析不出日期';
  return null;
}

// 每个指标取窗口内非 null 的数值；样本少于 5 个 → null（报告里写「样本不足」）。
function medianOf(values) {
  if (values.length < MIN_SAMPLES) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function metricValues(records, key) {
  return records
    .map((record) => (record && record.metrics ? record.metrics[key] : undefined))
    .filter((value) => typeof value === 'number' && Number.isFinite(value));
}

function stampOf(date) {
  const p = (n) => String(n).padStart(2, '0');
  return String(date.getFullYear()) + p(date.getMonth() + 1) + p(date.getDate()) +
    '-' + p(date.getHours()) + p(date.getMinutes()) + p(date.getSeconds());
}

function cell(value) {
  return String(value === undefined || value === null ? '—' : value).replace(/\|/g, '\\|');
}

// 报告里「基线状态」一行：整数不带小数点，其余留一位。
function num(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(1)));
}

function table(headers, rows) {
  const lines = ['| ' + headers.join(' | ') + ' |', '|' + headers.map(() => '---').join('|') + '|'];
  for (const row of rows) lines.push('| ' + row.map(cell).join(' | ') + ' |');
  return lines;
}

// 三条固定判不了的信号：记录里根本没有对应字段，不是「这一轮没发生」。
const UNJUDGEABLE = [
  ['规则冲突', '记录里没有字段能表达「两条规则在同一任务上对立」'],
  ['环境失败', '记录里没有这个字段；它由人类开发者补记（ENVIRONMENT.md 待补）'],
  ['扫描脚本自身异常', '记录是脚本顺利跑完才会写下的；脚本自己挂掉时没有记录可读'],
];

// 一份记录里某个指标的数值；不是数字就是 null（缺字段、字符串、null 都不算数）。
function metricOf(record, key) {
  const value = record && record.metrics ? record.metrics[key] : undefined;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function evidenceOf(records) {
  return records.map((entry) => entry.name);
}

// 逃逸缺陷：窗口内任一份 defects_escaped ≥1 → 命中，逐份列出是哪几份。
// 任何 1 次就报（EVAL.md「上报判定」），不看连续。
function judgeEscapedDefects(windowEntries) {
  const offending = windowEntries.filter((entry) => {
    const value = metricOf(entry.record, 'defects_escaped');
    return value !== null && value >= 1;
  });
  if (!offending.length) return null;
  return {
    signal: '逃逸缺陷',
    criterion: '窗口内任何一份 defects_escaped ≥ 1',
    value: offending.map((entry) => entry.name + '：' + metricOf(entry.record, 'defects_escaped')).join('；'),
    evidence: evidenceOf(offending),
    attribution: '审查或主树复验有洞',
    fields: {
      rule_id: 'defects_escaped',
      ratio: offending.length,
      skill_version: offending[0].record.skillVersion || null,
      doc_hash: offending[0].record.docHash || null,
      lint_version: offending[0].record.lintVersion || null,
      platform: offending[0].record.env ? offending[0].record.env.platform : null,
      shell: offending[0].record.env ? offending[0].record.env.shell : null,
      model: offending[0].record.env ? offending[0].record.env.model : null,
      size_bucket: offending[0].record.sizeBucket || null,
    },
  };
}

// 最近几份「参与判定」的记录：先按时间线取最后 N 份，其中有一份不完整就整条判不了——
// 不完整记录占着时间线上的位置，我们不知道那一轮发生了什么，连续性到此为止。
function lastCompleteEntries(entries, count) {
  const recent = entries.slice(-count);
  if (recent.length < count) return null;
  if (recent.some((entry) => incompleteReasonOf(entry.record) !== null)) return null;
  return recent;
}

// 规则连续违反：最近 3 份里同一个 check id 都存在且都是 ok:false → 命中。
// 哪一份缺这一项、或有一份是 ok:true，都不算——只报「同一条规则连着三次都不合格」。
function judgeRuleViolations(entries) {
  const recent = lastCompleteEntries(entries, CONTINUOUS_COUNT);
  if (recent === null) return [];
  const idsOf = (record) => new Set((Array.isArray(record.checks) ? record.checks : [])
    .map((check) => check && check.id).filter(Boolean));
  const failing = (record, id) => (Array.isArray(record.checks) ? record.checks : [])
    .some((check) => check && check.id === id && check.ok === false);
  const common = [...idsOf(recent[0].record)].filter((id) => recent.every((entry) => idsOf(entry.record).has(id)));
  return common.filter((id) => recent.every((entry) => failing(entry.record, id))).map((id) => ({
    signal: '规则连续违反',
    criterion: '最近 ' + CONTINUOUS_COUNT + ' 份记录的 checks 里同一项都是 ok:false（' + id + '）',
    value: '连续 ' + CONTINUOUS_COUNT + ' 份不合格',
    evidence: evidenceOf(recent),
    attribution: '规则不可执行 / 文档自相矛盾',
    fields: {
      rule_id: id,
      consecutive_tasks: CONTINUOUS_COUNT,
      skill_version: recent[CONTINUOUS_COUNT - 1].record.skillVersion || null,
      doc_hash: recent[CONTINUOUS_COUNT - 1].record.docHash || null,
      lint_version: recent[CONTINUOUS_COUNT - 1].record.lintVersion || null,
      platform: recent[CONTINUOUS_COUNT - 1].record.env ? recent[CONTINUOUS_COUNT - 1].record.env.platform : null,
      shell: recent[CONTINUOUS_COUNT - 1].record.env ? recent[CONTINUOUS_COUNT - 1].record.env.shell : null,
      model: recent[CONTINUOUS_COUNT - 1].record.env ? recent[CONTINUOUS_COUNT - 1].record.env.model : null,
      size_bucket: recent[CONTINUOUS_COUNT - 1].record.sizeBucket || null,
    },
  }));
}

// 困惑（本可自决的问）：EVAL.md 原话是「同类别 ≥3 次」，记录里没有「类别」这个维度，
// 退一步按「连续 3 个任务都有这种问」判——按窗口合计判会一有摩擦就报。
function judgeConfusion(entries) {
  const recent = lastCompleteEntries(entries, CONTINUOUS_COUNT);
  if (recent === null) return null;
  const values = recent.map((entry) => metricOf(entry.record, 'self_decidable_questions'));
  if (values.some((value) => value === null || value < 1)) return null;
  return {
    signal: '困惑（本可自决的问）',
    criterion: '最近 ' + CONTINUOUS_COUNT + ' 个任务都有本可自决的问（EVAL.md 的「同类别 ≥3 次」退让成「连续 3 个任务」）',
    value: values.join('、'),
    evidence: evidenceOf(recent),
    attribution: '契约缺判据',
    fields: {
      rule_id: 'self_decidable_questions',
      consecutive_tasks: CONTINUOUS_COUNT,
      skill_version: recent[CONTINUOUS_COUNT - 1].record.skillVersion || null,
      doc_hash: recent[CONTINUOUS_COUNT - 1].record.docHash || null,
      lint_version: recent[CONTINUOUS_COUNT - 1].record.lintVersion || null,
      platform: recent[CONTINUOUS_COUNT - 1].record.env ? recent[CONTINUOUS_COUNT - 1].record.env.platform : null,
      shell: recent[CONTINUOUS_COUNT - 1].record.env ? recent[CONTINUOUS_COUNT - 1].record.env.shell : null,
      model: recent[CONTINUOUS_COUNT - 1].record.env ? recent[CONTINUOUS_COUNT - 1].record.env.model : null,
      size_bucket: recent[CONTINUOUS_COUNT - 1].record.sizeBucket || null,
    },
  };
}

// 判据与归因指向写死在 EVAL.md「上报判定」；这里只放判与不判。
function judge(windowEntries, timeline) {
  const hits = [
    ...judgeRuleViolations(timeline),
    judgeConfusion(timeline),
    judgeEscapedDefects(windowEntries),
  ].filter(Boolean);
  return { hits, unjudgeable: [] };
}

function renderReport(state) {
  const { hits, unjudgeable, window, incomplete, span } = state;
  const lines = [];
  lines.push('# 跨任务报告');
  lines.push('');
  lines.push(...sectionConclusion(hits));
  lines.push(...sectionHits(hits));
  lines.push(...sectionUnjudgeable(unjudgeable));
  lines.push(...sectionBaseline(window, span));
  lines.push(...sectionIncomplete(incomplete));
  lines.push(...sectionReportFields(hits));
  return lines.join('\n') + '\n';
}

function sectionConclusion(hits) {
  return ['## 结论', '', hits.length ? '命中 ' + hits.length + ' 条要上报的信号。' : '没有命中要上报的信号。', ''];
}

function sectionHits(hits) {
  const lines = ['## 命中要上报的信号', ''];
  if (!hits.length) {
    lines.push('没有。', '');
    return lines;
  }
  lines.push(...table(['信号', '判据', '实际值', '证据（记录文件名）', '归因指向'],
    hits.map((hit) => [hit.signal, hit.criterion, hit.value, hit.evidence.join('、'), hit.attribution])));
  lines.push('');
  return lines;
}

function sectionUnjudgeable(rows) {
  return ['## 判不了的信号', '', ...table(['信号', '为什么判不了'], rows.map((row) => [row[0], row[1]])), ''];
}

function sectionBaseline(window, span) {
  const lines = ['## 基线状态', ''];
  lines.push('- 窗口：' + (window.from ? window.from + ' → ' + window.to : '空') + '，共 ' + window.records.length + ' 份');
  lines.push('- 跨度：' + (span === null ? '—' : num(span) + ' 天'));
  lines.push('');
  lines.push(...table(['指标', '中位数', '样本数'],
    METRIC_KEYS.map((key) => [key, window.medians[key] === null ? '样本不足' : num(window.medians[key]), window.samples[key]])));
  lines.push('');
  return lines;
}

function sectionIncomplete(incomplete) {
  const lines = ['## 不完整记录', ''];
  if (!incomplete.length) {
    lines.push('无。', '');
    return lines;
  }
  for (const entry of incomplete) lines.push('- ' + entry.name + '：' + entry.reason);
  lines.push('');
  return lines;
}

function sectionReportFields(hits) {
  const lines = ['## 上报字段', ''];
  if (!hits.length) {
    lines.push('没有命中，没有要上报的字段。', '');
    return lines;
  }
  for (const [i, hit] of hits.entries()) {
    lines.push('### 命中 ' + (i + 1) + '：' + hit.signal);
    lines.push('');
    for (const [key, value] of Object.entries(hit.fields)) {
      if (value === undefined || value === null) continue;
      lines.push('- ' + key + ': ' + value);
    }
    lines.push('');
  }
  return lines;
}

function writeReport(repoRoot, text) {
  const dir = path.join(paths.projectDir(repoRoot), 'reports');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = stampOf(new Date());
  let name = stamp + '.md';
  for (let n = 2; fs.existsSync(path.join(dir, name)); n++) name = stamp + '-' + n + '.md';
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error) {
    console.error(USAGE);
    console.error(parsed.error);
    process.exit(2);
  }
  const { opts } = parsed;

  let repoRoot;
  try {
    repoRoot = fs.realpathSync(opts.repoRoot || process.cwd());
  } catch {
    console.error('--repo-root 不存在或不可读: ' + (opts.repoRoot || process.cwd()));
    process.exit(2);
  }

  const runsDir = runsDirOf(repoRoot);
  const names = runFilesOf(runsDir);
  if (!names.length) {
    console.error('还没有记录，先跑一次 lint');
    process.exit(2);
  }

  const entries = readRecords(runsDir, names);
  const incomplete = entries.filter((entry) => incompleteReasonOf(entry.record) !== null)
    .map((entry) => ({ name: entry.name, reason: incompleteReasonOf(entry.record) }));
  const usable = entries.filter((entry) => incompleteReasonOf(entry.record) === null);
  const windowEntries = usable.slice(-WINDOW_SIZE);
  const window = windowEntries.map((entry) => entry.record);

  const medians = {};
  const samples = {};
  for (const key of METRIC_KEYS) {
    const values = metricValues(window, key);
    samples[key] = values.length;
    medians[key] = medianOf(values);
  }
  const finished = window.map((record) => Date.parse(record.finishedAt));
  const span = finished.length ? (Math.max(...finished) - Math.min(...finished)) / DAY_MS : null;

  const judged = judge(windowEntries, entries);
  const hits = judged.hits;
  const report = renderReport({
    hits,
    unjudgeable: UNJUDGEABLE.concat(judged.unjudgeable),
    window: {
      records: window,
      medians,
      samples,
      from: window.length ? window[0].finishedAt : null,
      to: window.length ? window[window.length - 1].finishedAt : null,
    },
    incomplete,
    span,
  });

  writeReport(repoRoot, report);
  console.log(report);
  process.exit(hits.length ? 1 : 0);
}

module.exports = { METRIC_KEYS, REPORT_KEYS, WINDOW_SIZE, CONTINUOUS_COUNT, MIN_SAMPLES, TREND_MIN_DAYS, parseArgs, medianOf };

if (require.main === module) main();
