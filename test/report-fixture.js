// report.js 的测试夹具：在临时目录里造一桶 run 记录，不跑 lint（慢，而且它会挑分支名）。
// 文件名不带 .test，所以 node --test "test/*.test.js" 不会把它当测试文件跑。
//
// 记录按 EVAL.md「run 记录」的形状直接写：测试关心的是「窗口、中位数、判据」，
// 不关心 lint 怎么把记录造出来的——那是 lint 自己的测试的事。
//
// 临时仓库必须是真 git 仓库：tools/paths.js 靠 git rev-parse --git-common-dir 找主工作树根，
// 而 git -C 会静默向上层目录解析（ENVIRONMENT.md 里那条）。不 init 的话，临时目录在
// 某个仓库的子目录下时两边算出的桶会不一样。
const fs = require('node:fs');
const path = require('node:path');
const { git, hashOfRealPath } = require('./helpers');

const METRIC_KEYS = [
  'human_interrupts', 'self_decidable_questions', 'rework', 'main_context_peak_tokens',
  'subagent_token_ratio', 'skill_overhead_ratio', 'defects_caught', 'defects_escaped',
  'reviewer_false_positives', 'reviewer_findings',
];

// 基准时刻固定住：「跨度 14 天」这类判据才可控。用中午，跨时区也不会翻到下一天。
const BASE_TIME = Date.parse('2026-01-01T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function isoAt(dayOffset, minuteOffset = 0) {
  return new Date(BASE_TIME + dayOffset * DAY + minuteOffset * 60 * 1000).toISOString();
}

// 临时仓库：git init 一下，桶算法两边才一致。
function makeReportRepo(dir) {
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  git(['init', '-b', 'main'], repo);
  return repo;
}

function bucketDirOf(dataRoot, repo) {
  return path.join(dataRoot, 'projects', hashOfRealPath(repo));
}

function runsDirOf(dataRoot, repo) {
  return path.join(bucketDirOf(dataRoot, repo), 'runs');
}

function reportsDirOf(dataRoot, repo) {
  return path.join(bucketDirOf(dataRoot, repo), 'reports');
}

// 默认记录：checks 全过、指标全 null（与 lint.js 刚写完的那份同形）。
function record(overrides) {
  const given = overrides || {};
  const metrics = {};
  for (const key of METRIC_KEYS) metrics[key] = null;
  Object.assign(metrics, given.metrics || {});
  const checks = given.checks || [
    { id: 'pipeline-files', ok: true, detail: '.pipeline/ 四文件齐且非空' },
    { id: 'scope', ok: true, detail: '相对 main 没有范围外的改动' },
    { id: 'executor-full-test', ok: true, detail: 'executor.md 记了全量测试命令与退出码 0' },
    { id: 'reviewer-full-test', ok: true, detail: 'reviewer.md 记了全量测试命令与退出码 0' },
  ];
  const base = {
    schema: 1,
    task: 'fixture-task',
    branch: 'fixture-task',
    finishedAt: given.finishedAt || isoAt(0),
    skillVersion: '0.0.0-fixture',
    docHash: '0123456789ab',
    lintVersion: '1',
    env: { platform: 'win32', shell: null, node: 'v0.0.0', model: null },
    sizeBucket: '<50',
    changedLines: 1,
    checks,
    metrics,
    pending: METRIC_KEYS.filter((key) => metrics[key] === null),
    verdict: checks.every((c) => c.ok) ? 'ok' : 'checks-failed',
  };
  // extra 里的键直接盖到记录上（造缺 schema、坏 finishedAt 那类记录用）。
  return Object.assign(base, given.extra || {});
}

// 写一组记录：文件名前缀就是时间，字典序即时间序。dayOffset 用来排先后。
function writeRuns(dataRoot, repo, entries) {
  const dir = runsDirOf(dataRoot, repo);
  fs.mkdirSync(dir, { recursive: true });
  for (const entry of entries) {
    fs.writeFileSync(path.join(dir, entry.name), JSON.stringify(entry.record, null, 2) + '\n');
  }
  return dir;
}

// 造 n 份默认记录，第 i 份落在第 i 天（跨度 = n-1 天）。
// 文件名按天编号，所以字典序就是时间序。
function dayEntries(n, patches) {
  const entries = [];
  for (let i = 0; i < n; i++) {
    entries.push({ name: nameOf(i), record: record(Object.assign({ finishedAt: isoAt(i) }, (patches || {})[i] || {})) });
  }
  return entries;
}

// 文件名前缀按基准时间加 i 天：yyyyMMdd-HHmmss，与 lint.js 同款。
function stampAt(dayOffset, minuteOffset) {
  const d = new Date(BASE_TIME + dayOffset * DAY + (minuteOffset || 0) * 60 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return String(d.getUTCFullYear()) + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) +
    '-' + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds());
}

function nameOf(dayOffset, suffix) {
  return stampAt(dayOffset) + '-' + (suffix || 'task') + '.json';
}

module.exports = {
  METRIC_KEYS, BASE_TIME, DAY, isoAt, stampAt, nameOf, makeReportRepo,
  bucketDirOf, runsDirOf, reportsDirOf, record, writeRuns, dayEntries,
};
