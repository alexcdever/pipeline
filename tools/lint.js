#!/usr/bin/env node
// lint —— 任务收尾的四项确定性检查，外加一份 run 记录（EVAL.md「指标口径」）。只做确定性动作。
// 用法: node tools/lint.js --repo-root <path> [--base <branch>] [--id <task>] [--set <key>=<value>]
// 退出码: 0 四项全过 / 1 有项不过 / 2 用法错误（与 tools/paths.js 同一档）
// 记录落在 require('./paths').projectDir(repoRoot)/runs/ 下，一个任务一个文件，不追加。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const paths = require('./paths');

const USAGE = 'usage: node tools/lint.js --repo-root <path> [--base <branch>] [--id <task>] [--set <key>=<value>]';

const PIPELINE_FILES = ['task.md', 'progress.md', 'executor.md', 'reviewer.md'];

const METRIC_KEYS = [
  'human_interrupts',
  'self_decidable_questions',
  'rework',
  'main_context_peak_tokens',
  'subagent_token_ratio',
  'skill_overhead_ratio',
  'defects_caught',
  'defects_escaped',
  'reviewer_false_positives',
  // 审查报告里的总条数：误报率要分母，光有分子算不出来（EVAL.md「指标口径」）。
  'reviewer_findings',
];

function firstLine(text) {
  const line = String(text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
  return line || '(没有输出)';
}

function readTextOrNull(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

// 只认下面这四种带值的参数；--set 可以重复。别的写法一律按用法错误处理。
function parseArgs(argv) {
  const opts = { repoRoot: null, base: 'main', id: null, sets: [] };
  const valued = new Map([['--repo-root', 'repoRoot'], ['--base', 'base'], ['--id', 'id']]);
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--set') {
      const raw = argv[i + 1];
      if (raw === undefined) return { error: '--set 缺少 <键>=<值>' };
      const eq = raw.indexOf('=');
      if (eq <= 0) return { error: '--set 的值要写成 <键>=<值>：' + raw };
      opts.sets.push({ key: raw.slice(0, eq), value: raw.slice(eq + 1) });
      i++;
      continue;
    }
    const field = valued.get(token);
    if (!field) return { error: '识别不了的参数：' + token };
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) return { error: token + ' 缺少值' };
    opts[field] = value;
    i++;
  }
  return { opts };
}

// 第 1 项：.pipeline/ 四文件都在且非空。
function checkPipelineFiles(repoRoot) {
  const dir = path.join(repoRoot, '.pipeline');
  const missing = [];
  const empty = [];
  for (const name of PIPELINE_FILES) {
    const text = readTextOrNull(path.join(dir, name));
    if (text === null) missing.push(name);
    else if (!text.trim()) empty.push(name);
  }
  if (!missing.length && !empty.length) {
    return { id: 'pipeline-files', ok: true, detail: '.pipeline/ 四文件齐且非空' };
  }
  const parts = [];
  if (missing.length) parts.push('缺 ' + missing.join('、'));
  if (empty.length) parts.push('内容为空 ' + empty.join('、'));
  return { id: 'pipeline-files', ok: false, detail: '.pipeline/ 下' + parts.join('；') };
}

// 第 2 项：范围没越。scope_check.js 与 lint.js 同目录——lint 也会用在别人的项目上，
// 那个项目的 tools/ 里不一定有它。
function checkScope(repoRoot, base) {
  const script = path.join(__dirname, 'scope_check.js');
  const result = spawnSync(process.execPath, [script, '--worktree', repoRoot, '--base', base], { encoding: 'utf8' });
  if (result.error) {
    return { id: 'scope', ok: false, detail: '跑不了 scope_check.js：' + result.error.message };
  }
  if (result.status !== 0) {
    return {
      id: 'scope',
      ok: false,
      detail: 'scope_check.js 退出码 ' + result.status + '：' + firstLine(result.stderr || result.stdout),
    };
  }
  let out;
  try {
    out = JSON.parse(result.stdout);
  } catch {
    return { id: 'scope', ok: false, detail: 'scope_check.js 的输出不是 JSON：' + firstLine(result.stdout) };
  }
  if (!Array.isArray(out.outOfScope)) {
    return { id: 'scope', ok: false, detail: 'scope_check.js 的输出里没有 outOfScope' };
  }
  if (out.outOfScope.length === 0) {
    return { id: 'scope', ok: true, detail: '相对 ' + base + ' 没有范围外的改动' };
  }
  return {
    id: 'scope',
    ok: false,
    detail: '范围外的改动 ' + out.outOfScope.length + ' 个：' + out.outOfScope.join('、'),
  };
}

// 全量测试命令：task.md 里「- 全量测试命令：」那行冒号后第一对反引号里的内容。
function fullTestCommandOf(taskText) {
  if (taskText === null) return null;
  const line = /^[ \t]*-[ \t]*全量测试命令：[ \t]*(.*)$/m.exec(taskText);
  if (!line) return null;
  const tick = /`([^`]+)`/.exec(line[1]);
  return tick ? tick[1] : null;
}

// 验证方式公开放弃选跑的声明是「回落全量」，否则必然全量。
// 任务记录和测试章程共用的命令行格式：- 标签：`命令`
function parseDeclaredCommands(taskText) {
  const s = taskText || '';
  const modeMatches = [...s.matchAll(/^[ \t]*-[ \t]*验证方式(?:（[^）\n]+）)?[：:][ \t]*(.*)$/gm)];
  let mode = 'full';
  if (modeMatches.length) {
    const t = modeMatches.at(-1)[1].trim();
    if (/^影响集(?:$|[；;，,（(\s])/.test(t)) {
      let rest = t;
      let fallback = false;
      rest = rest.replace(/是否回落全量\s*(?:[：:（(]\s*)?(是|有|确|否|无|不|未)(?:\s*[）)])?/g, (_, v) => {
        if (/^(?:是|有|确)$/.test(v)) fallback = true;
        return '';
      });
      rest = rest.replace(/是否回落全量/g, '');
      rest = rest.replace(/回落全量\s*(?:[：:（(]\s*)?(是|有|确|否|无|不|未)(?:\s*[）)])?/g, (_, v) => {
        if (/^(?:是|有|确)$/.test(v)) fallback = true;
        return '';
      });
      rest = rest.replace(/(?:未计划|没有打算|不打算|不准备|不计划|不需要|不需|无需|无须|不用|没有|未|不|没)\s*(?:再|去|要)?\s*回落全量/g, '');
      mode = fallback || rest.includes('回落全量') ? 'full' : 'impact';
    } else if (/^全量/.test(t)) mode = 'full';
    else return { full: null, statics: [], mode: null, error: '验证方式不清楚，必须写全量或影响集，并注明是否回落全量' };
  }
  const fullText = /^[ \t]*-[ \t]*全量(?:测试)?命令[：:][ \t]*(.*)$/m.exec(s)?.[1];
  const full = fullText ? [...fullText.matchAll(/`([^`]+)`/g)].map((x) => x[1]) : [];
  const staticLines = s.split(/\r?\n/).filter((x) => /^[ \t]*-[ \t]*静态检查命令[：:]/.test(x));
  const statics = [];
  let none = false;
  if (!staticLines.length) return { full, statics, mode, error: '缺少静态检查命令声明（没有就写「无静态检查」）' };
  for (const line of staticLines) {
    const content = line.replace(/^[^：:]*[：:]/, '').trim();
    if (content === '无静态检查') { none = true; continue; }
    if (/无静态检查/.test(content)) return { full, statics, mode, error: '静态检查不能同时写命令与无静态检查' };
    const cmds = [...line.matchAll(/`([^`]+)`/g)].map((x) => x[1]);
    if (!cmds.length) return { full, statics, mode, error: '静态检查命令声明缺少反引号' };
    statics.push(...cmds);
  }
  if (none && statics.length) return { full, statics, mode, error: '静态检查不能同时写命令与无静态检查' };
  return { full, statics, mode, error: full.length ? null : 'task.md 里没记全量测试命令' };
}

function verificationModeOf(taskText) {
  return parseDeclaredCommands(taskText).mode;
}

// 一行一条执行记录，按出现顺序保留重复和超时。
function verificationResults(text) {
  const records = [];
  const impact = new Set();
  for (const line of String(text).split(/\r?\n/)) {
    const entry = /^\s*(?:(?:[-*]|\d+\.)\s+)?(?:(影响集|静态检查|全量(?:测试)?)(?:（[^）]*）)?[：:]?\s*)?`([^`]+)`\s*(?:→|[，,:：])?\s*(.*)$/.exec(line);
    if (!entry) continue;
    const [, rawType, command, tail] = entry;
    const type = rawType || null;
    if (type === '影响集') impact.add(command);
    const exit = /^(?:退出码|退出|exit(?:\s+code)?)\s*[:：=]?\s*(-?\d+)(?=$|[\s,，。;；:：]|[（(])/i.exec(tail);
    const blocked = /^(?:未跑|未执行|没跑|没有跑|超时|失败|timed?\s*out|not run|failed)(?=$|[\s,，。;；:：（(])/i.test(tail);
    if (!exit && !blocked) continue;
    records.push({ type, command, exit: blocked ? null : Number(exit[1]) });
  }
  return { records, impact: [...impact] };
}

function checkRecordedFullTest(id, docName, docText, command, taskText) {
  const fail = (detail) => ({ id, ok: false, detail });
  if (taskText === null) return fail('读不到 .pipeline/task.md');
  if (!command) return fail('task.md 里没记全量测试命令');
  if (docText === null) return fail('没有 .pipeline/' + docName);
  const spec = parseDeclaredCommands(taskText);
  if (spec.error) return fail(spec.error);
  const { records, impact } = verificationResults(docText);
  const lacking = [];
  function check(cmd, label) {
    const own = records.filter((x) => x.command === cmd);
    if (!own.length) {
      lacking.push((label === '全量测试' && !docText.includes('`' + cmd + '`')) ? '没记全量测试命令「' + cmd + '」' : label + '没记退出码，需单列 `' + cmd + '` 退出码 0');
    } else {
      const last = own.at(-1);
      if (last.exit === null) lacking.push(label + '未跑、失败或超时：' + cmd);
      else if (last.exit !== 0) lacking.push(label + '退出码不是 0：' + cmd);
    }
  }
  if (spec.mode === 'impact') {
    for (const cmd of impact) check(cmd, '影响集');
    if (!impact.length) check(command, '全量测试');
    if (!impact.length && !lacking.length && !records.some((x) => x.command === command)) {
      // 允许在回落声明缺失时保守地接受显式全量记录，不接受没有命令的「影响集未跑」。
      lacking.push('影响集验证没记命令与退出码 0');
    }
    if (!impact.length && !lacking.length && records.some((x) => x.command === command)) check(command, '全量测试');
  } else check(command, '全量测试');
  for (const cmd of spec.statics) check(cmd, '静态检查');
  if (lacking.length) return fail(docName + ' ' + lacking.join('、'));
  return { id, ok: true, detail: docName + ' 记了验证命令与退出码 0' };
}

// SKILL.md 相对脚本自己找，不相对 --repo-root：lint 用在别人的项目上时，那边没有 SKILL.md。
function skillInfo() {
  const text = readTextOrNull(path.resolve(__dirname, '..', 'SKILL.md'));
  if (text === null) return { skillVersion: null, docHash: null };
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const version = front ? /^version:[ \t]*(.+?)[ \t]*$/m.exec(front[1]) : null;
  return {
    skillVersion: version ? version[1] : null,
    docHash: crypto.createHash('sha256').update(text).digest('hex').slice(0, 12),
  };
}

function gitOut(repoRoot, args) {
  const result = spawnSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8' });
  if (result.error || result.status !== 0) return null;
  return String(result.stdout);
}

function sizeBucketOf(n) {
  if (n === null) return null;
  if (n < 50) return '<50';
  if (n <= 500) return '50-500';
  return '>500';
}

// 增删行数：git diff --shortstat <base>...HEAD 里两处数字相加。算不出来填 null，不猜。
function changedLinesOf(repoRoot, base) {
  const out = gitOut(repoRoot, ['diff', '--shortstat', base + '...HEAD']);
  if (out === null) return { changedLines: null, sizeBucket: null };
  const line = out.trim();
  if (!line) return { changedLines: 0, sizeBucket: sizeBucketOf(0) };
  const inserted = /(\d+)\s*(?:insertions?|插入)/i.exec(line);
  const deleted = /(\d+)\s*(?:deletions?|删除)/i.exec(line);
  if (!inserted && !deleted) return { changedLines: null, sizeBucket: null };
  const total = (inserted ? Number(inserted[1]) : 0) + (deleted ? Number(deleted[1]) : 0);
  return { changedLines: total, sizeBucket: sizeBucketOf(total) };
}

function pendingOf(metrics) {
  return METRIC_KEYS.filter((key) => metrics[key] === null || metrics[key] === undefined);
}

function emptyMetrics() {
  const metrics = {};
  for (const key of METRIC_KEYS) metrics[key] = null;
  return metrics;
}

// 文件名前缀按本地时间（人看 runs/ 目录时就是自己手表上的时间）；finishedAt 才是带时区的绝对时间。
function stampOf(date) {
  const p = (n) => String(n).padStart(2, '0');
  return String(date.getFullYear()) + p(date.getMonth() + 1) + p(date.getDate()) +
    '-' + p(date.getHours()) + p(date.getMinutes()) + p(date.getSeconds());
}

function safeFileName(text) {
  return String(text).replace(/[\\/:*?"<>|]/g, '-');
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

function writeRecord(repoRoot, record) {
  const dir = runsDirOf(repoRoot);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, stampOf(new Date()) + '-' + safeFileName(record.task) + '.json');
  fs.writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
  return file;
}

// --set 的值：只认十进制数字（可带负号与小数），别的一律按字符串原样存。
// 不用 Number()：它会把 1e3、0x10、' 3 '、Infinity 都吃成数字，记录里就分不清
// 「填了 1000」与「写错了 1e3」——这些数是给跨任务比基线用的，不能这么含糊。
function parseSetValue(value) {
  return /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value;
}

// --set：只改 runs/ 里字典序最后那份（文件名前缀是时间，字典序即时间序），不新写记录。
// 键只认 METRIC_KEYS：verdict / checks / schema 这些是脚本算出来的**结论**，--set 的语义
// 只是「补记指标」——一个键名笔误（想写 rework 写成 verdict）就能把不合格的记录洗成合格的，
// 跨任务比基线时看不出来。所以键不认识就在写盘之前挡掉。
function applySets(repoRoot, sets) {
  const unknown = sets.map((set) => set.key).filter((key) => !METRIC_KEYS.includes(key));
  if (unknown.length) {
    // 先整批查键再动盘：不能改掉一半再报错。
    console.error('--set 只认指标键：' + unknown.join('、') + '（可用的键：' + METRIC_KEYS.join('、') + '）');
    process.exit(2);
  }
  const dir = runsDirOf(repoRoot);
  const files = runFilesOf(dir);
  if (!files.length) {
    console.error('还没有记录，先跑一次 lint');
    process.exit(2);
  }
  const file = path.join(dir, files[files.length - 1]);
  let record;
  try {
    record = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    // 记录是后面跨任务判断用的：读不动就点名哪个文件、退 2，别吐一段栈让人以为脚本自己崩了。
    // 报错必须是一行：JSON.parse 的消息里可能带换行与输入片段，压成一行才不会看着像栈。
    const reason = String(error && error.message ? error.message : error).replace(/\s*\r?\n\s*/g, ' ');
    console.error('记录不是合法 JSON：' + file + '（' + reason + '）');
    process.exit(2);
  }
  if (!record.metrics) record.metrics = emptyMetrics();
  for (const { key, value } of sets) record.metrics[key] = parseSetValue(value);
  record.pending = pendingOf(record.metrics);
  fs.writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
  console.log(JSON.stringify(record, null, 2));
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
  try {
    paths.projectDir(repoRoot);
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }

  if (opts.sets.length) {
    applySets(repoRoot, opts.sets);
    return;
  }

  const base = opts.base;
  const taskText = readTextOrNull(path.join(repoRoot, '.pipeline', 'task.md'));
  const command = fullTestCommandOf(taskText);
  const executorText = readTextOrNull(path.join(repoRoot, '.pipeline', 'executor.md'));
  const reviewerText = readTextOrNull(path.join(repoRoot, '.pipeline', 'reviewer.md'));
  const branch = (gitOut(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']) || '').trim() || null;
  const { changedLines, sizeBucket } = changedLinesOf(repoRoot, base);
  const skill = skillInfo();

  const checks = [
    checkPipelineFiles(repoRoot),
    checkScope(repoRoot, base),
    checkRecordedFullTest('executor-full-test', 'executor.md', executorText, command, taskText),
    checkRecordedFullTest('reviewer-full-test', 'reviewer.md', reviewerText, command, taskText),
  ];
  const metrics = emptyMetrics();
  const record = {
    schema: 1,
    task: opts.id || branch || 'unknown',
    branch,
    finishedAt: new Date().toISOString(),
    skillVersion: skill.skillVersion,
    docHash: skill.docHash,
    lintVersion: '1',
    env: {
      platform: process.platform,
      shell: process.env.SHELL ? path.basename(process.env.SHELL) : null,
      node: process.version,
      model: null,
    },
    sizeBucket,
    changedLines,
    verification: { mode: verificationModeOf(taskText) },
    checks,
    metrics,
    pending: pendingOf(metrics),
    verdict: checks.every((c) => c.ok) ? 'ok' : 'checks-failed',
  };

  writeRecord(repoRoot, record);
  console.log(JSON.stringify(record, null, 2));
  process.exit(record.verdict === 'ok' ? 0 : 1);
}

// METRIC_KEYS 导出给测试用：EVAL.md「指标口径」表要与它同名同序，两边改一边就得红。
// 选导出而不是让测试正则读源码——正则跟着实现形状走，换个写法就假红；导出的是模块
// 真正拿去校验 --set 的那份常量，测试与实现共用一个事实源。
module.exports = { METRIC_KEYS };

if (require.main === module) main();