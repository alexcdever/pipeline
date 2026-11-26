#!/usr/bin/env node
// issue —— 把跨任务报告「上报字段」里的命中变成待人确认的预填 issue 链接与草稿。只做确定性动作。
// 用法: node tools/issue.js --repo-root <path> [--repo <owner/name>] [--force]
// 退出码: 0 没有新草稿 / 1 生成了新草稿 / 2 用法错误、没有报告、报告坏了、记账坏了、取不到仓库
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const paths = require('./paths');
const { REPORT_KEYS } = require('./report');

const USAGE = 'usage: node tools/issue.js --repo-root <path> [--repo <owner/name>] [--force]';

// 只认这三个；--help 不实现，别的写法一律按用法错误处理。
function parseArgs(argv) {
  const opts = { repoRoot: null, repo: null, force: false };
  const valued = new Map([['--repo-root', 'repoRoot'], ['--repo', 'repo']]);
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--force') {
      opts.force = true;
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

// 最新那份报告 = 文件名字典序最后一个 .md。时间戳前缀就是时间序，report.js 的
// -2/-3 后缀排在无后缀的那份之后，所以「最后」也确实是最新写的那份。
function latestReportFile(reportsDir) {
  let names;
  try {
    names = fs.readdirSync(reportsDir);
  } catch {
    return null;
  }
  const reports = names.filter((name) => name.endsWith('.md')).sort();
  return reports.length ? path.join(reportsDir, reports[reports.length - 1]) : null;
}

// 报告里「## 命中要上报的信号」那张表：信号 → 判据。它是给人看的归因，
// 拿到就写进草稿，拿不到（表被改坏、节被删）就整节省略，不拿它当解析失败。
function criteriaOf(lines) {
  const criteria = new Map();
  const start = lines.findIndex((line) => line === '## 命中要上报的信号');
  if (start === -1) return criteria;
  let end = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  if (end === -1) end = lines.length;
  for (const line of lines.slice(start + 1, end)) {
    if (!line.startsWith('| ') || line.startsWith('| 信号 ') || line.startsWith('|---')) continue;
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    if (cells.length >= 2 && cells[0] && cells[1]) criteria.set(cells[0], cells[1]);
  }
  return criteria;
}

// 「## 上报字段」一节：每条命中是「### 命中 <n>：<信号>」加若干「- <键>: <值>」行。
// 报告是 Windows 上写的，\r\n 与 \n 都要认。
function parseHits(text) {
  const lines = text.split(/\r?\n/);
  const hits = [];
  let current = null;
  let inSection = false;
  for (const line of lines) {
    if (line.startsWith('## ')) {
      inSection = line.trim() === '## 上报字段';
      current = null;
      continue;
    }
    if (!inSection) continue;
    const heading = /^### 命中 \d+：(.+)$/.exec(line);
    if (heading) {
      current = { signal: heading[1].trim(), fields: {} };
      hits.push(current);
      continue;
    }
    if (current === null) continue;
    const field = /^- ([A-Za-z_][A-Za-z0-9_]*): (.*)$/.exec(line);
    if (field) current.fields[field[1]] = field[2];
  }
  const criteria = criteriaOf(lines);
  for (const hit of hits) hit.criterion = criteria.get(hit.signal) || null;
  return hits;
}

// 字段必须落在 EVAL.md「上报内容白名单」里：代码、路径、prompt 不能从这个口子漏出去。
// 越界时当场退 2 而不是跳过那个键——跳过等于把一份残缺的草稿当成完整的发出去。
function checkWhitelist(hits) {
  for (const hit of hits) {
    for (const key of Object.keys(hit.fields)) {
      if (!REPORT_KEYS.includes(key)) {
        throw new Error('上报字段越出白名单：' + hit.signal + ' 里有 ' + key);
      }
    }
  }
}

// 指纹：同一条命中跨报告、跨机器只该有一份草稿。信号与字段一起算，
// 键按字典序排——报告的字段顺序变了不算新命中。
function fingerprintOf(hit) {
  const lines = Object.keys(hit.fields).sort().map((key) => '- ' + key + ': ' + hit.fields[key]);
  return crypto.createHash('sha256').update(hit.signal + '\n' + lines.join('\n')).digest('hex').slice(0, 8);
}

// 严格百分号编码：空格是 %20 不是 +，+ 自己也要编成 %2B。
// 不用 URLSearchParams——它把空格写成 +，还会把若干字符留成原样。
function encode(text) {
  return encodeURIComponent(text);
}

// 标题也带 rule_id：只在正文截断的话，长值会从标题这一路原样漏进链接。
function titleOf(hit) {
  return '[pipeline] ' + hit.signal + (hit.fields.rule_id ? '：' + renderValue('rule_id', hit.fields.rule_id) : '');
}

function bodyOf(hit, fingerprint) {
  const lines = ['这份草稿由 pipeline 的 tools/issue.js 生成，人确认后才发', '', '## 字段', ''];
  for (const [key, value] of Object.entries(hit.fields)) lines.push('- ' + key + ': ' + renderValue(key, value));
  lines.push('');
  if (hit.criterion) {
    lines.push('## 判据', '', hit.criterion, '');
  }
  lines.push('<!-- fingerprint: ' + fingerprint + ' -->');
  return lines.join('\n');
}

// 预填链接。整条 URL 有长度上限，超了 GitHub 只会回一个 414，所以宁可在这里当场炸，
// 也不让人点开一个打不开的链接——错误里点名是哪条命中，也报出实际长度，
// 人拿着这个数才知道要删多少、该收哪几个字段。
function urlOf(slug, hit, fingerprint) {
  const url = 'https://github.com/' + slug + '/issues/new?title=' + encode(titleOf(hit)) +
    '&body=' + encode(bodyOf(hit, fingerprint));
  const bytes = Buffer.byteLength(url, 'utf8');
  if (bytes >= URL_LIMIT) {
    throw new Error('预填链接超过 ' + URL_LIMIT + ' 字节（实测 ' + bytes + ' 字节）：' + hit.signal);
  }
  return url;
}

const URL_LIMIT = 8192;

// 自由文本是人自己填的，没有长度纪律；给个上限免得一个粘贴的事故把链接撑爆。
// 截断留在正文渲染里做，指纹照原样算——同一条命中不该因为值被截过就变成另一条。
const TEXT_LIMIT = 200;
const TRUNCATED_MARK = '（截断）';
const FREE_TEXT_KEYS = new Set(['human_decision', 'rule_id']);

function renderValue(key, value) {
  const text = String(value);
  if (!FREE_TEXT_KEYS.has(key) || text.length <= TEXT_LIMIT) return text;
  return text.slice(0, TEXT_LIMIT) + TRUNCATED_MARK;
}

// 记账 issues.json：跨报告、跨运行的去重全靠它。只认 schema 1；文件不存在当空数组。
// 坏掉的记账不覆盖——那是别人攒下来的历史，覆盖掉就等于把已经生成过的草稿全忘了。
function readLedger(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { schema: 1, items: [] };
  }
  let ledger;
  try {
    ledger = JSON.parse(text);
  } catch (error) {
    const reason = String(error && error.message ? error.message : error).replace(/\s*\r?\n\s*/g, ' ');
    throw new Error('issues.json 不是合法 JSON：' + file + '（' + reason + '）');
  }
  if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger) || ledger.schema !== 1 ||
    !Array.isArray(ledger.items)) {
    throw new Error('issues.json 不是 schema 1：' + file);
  }
  return ledger;
}

function writeLedger(file, ledger) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(ledger, null, 2) + '\n');
}

function stampOf(date) {
  const p = (n) => String(n).padStart(2, '0');
  return String(date.getFullYear()) + p(date.getMonth() + 1) + p(date.getDate()) +
    '-' + p(date.getHours()) + p(date.getMinutes()) + p(date.getSeconds());
}

// 草稿落在 issues/ 下，文件名按 report.js 的规矩撞了就加 -2、-3。
// 同一次运行里 n 递增本来就撞不上；跨运行撞上是因为同一秒内又跑了一次。
function writeDraft(dir, stamp, n, text) {
  fs.mkdirSync(dir, { recursive: true });
  const base = stamp + '-' + n;
  let name = base + '.md';
  for (let k = 2; fs.existsSync(path.join(dir, name)); k++) name = base + '-' + k + '.md';
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

function draftTextOf(hit, fingerprint, url) {
  return [
    '# ' + titleOf(hit),
    '',
    bodyOf(hit, fingerprint),
    '',
    '## 链接',
    '',
    url,
    '',
  ].join('\n');
}

// 仓库 slug 取自 origin 远端：URL 得指到人真能点开的地方，猜一个或写死一个都是错的。
// 取不到就返回 null，由调用方退 2——生成一条点不开的链接比不生成更糟。
// 认四种写法：git@github.com:owner/repo[.git]、https://github.com/owner/repo[.git]、
// ssh://git@github.com/owner/repo[.git]。别的主机（含本地路径与自建 GitLab）一律不算。
function repoSlugOf(repoRoot) {
  const result = spawnSync('git', ['-C', repoRoot, 'remote', 'get-url', 'origin'], { encoding: 'utf8' });
  if (result.error || result.status !== 0) return null;
  const remote = String(result.stdout).trim();
  const match = /^(?:git@github\.com:|https?:\/\/github\.com\/|ssh:\/\/git@github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(remote);
  return match ? match[1] + '/' + match[2] : null;
}

// --repo 优先于远端：远端取不到、或者要发到别的仓库时，人就给这一个。
// 形式必须是正好一个斜杠的 owner/name——拼进 URL 之前不校验，错了只会得到一条打不开的链接。
function slugOf(opts, repoRoot) {
  if (opts.repo === null) return repoSlugOf(repoRoot);
  const parts = opts.repo.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error('--repo 要写成 owner/name：' + opts.repo);
  }
  return opts.repo;
}

// 用法 / 数据错误统一收场：标准错误一行、退 2、不吐 Node 栈。
// 崩溃栈对跑 CLI 的人没有信息量，只说清哪条命中、哪个文件坏了就够了。
function exitDataError(error) {
  console.error(error.message);
  process.exit(2);
}

// 构造期：把这一轮要写的东西全算出来，一个字节都不落盘。
// urlOf 撞上限这类可预见的失败全抛在这里，所以它整段跑完之前，issues/ 与 issues.json 都还没被碰过。
// 返回的 steps 与 hits 一一对应：被去重挡掉的命中留一个没有 url 的占位，落盘时才打「已经生成过」。
function planSteps(slug, hits, ledger, force) {
  const steps = [];
  for (const hit of hits) {
    const fingerprint = fingerprintOf(hit);
    if (!force && ledger.items.some((item) => item && item.fingerprint === fingerprint)) {
      steps.push({ hit, fingerprint });
      continue;
    }
    const url = urlOf(slug, hit, fingerprint);
    steps.push({ hit, fingerprint, url, text: draftTextOf(hit, fingerprint, url) });
  }
  return steps;
}

// 落盘期：这一步起才碰盘。草稿逐个写、记账最后写一次，返回生成了几份。
// 草稿名里的 n 按命中序号（i + 1）走，被去重挡掉的命中仍占它的号——跨运行的草稿名才对得上。
function commitSteps(issuesDir, ledgerFile, ledger, stamp, reportFile, steps) {
  let created = 0;
  for (const [i, step] of steps.entries()) {
    if (step.url === undefined) {
      console.log('已经生成过：' + step.fingerprint + '（' + step.hit.signal + '）');
      continue;
    }
    const draft = writeDraft(issuesDir, stamp, i + 1, step.text);
    ledger.items.push({
      fingerprint: step.fingerprint,
      signal: step.hit.signal,
      report: reportFile,
      draft,
      createdAt: new Date().toISOString(),
    });
    console.log(step.url);
    created++;
  }
  if (created) writeLedger(ledgerFile, ledger);
  return created;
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

  const reportFile = latestReportFile(path.join(paths.projectDir(repoRoot), 'reports'));
  if (reportFile === null) {
    console.error('还没有报告，先跑一次 report');
    process.exit(2);
  }

  let slug;
  try {
    slug = slugOf(opts, repoRoot);
  } catch (error) {
    console.error(USAGE);
    console.error(error.message);
    process.exit(2);
  }
  if (slug === null) {
    console.error('取不到 GitHub 仓库：origin 远端不是 GitHub 地址，也没有给 --repo');
    process.exit(2);
  }

  const bucketDir = paths.projectDir(repoRoot);
  const issuesDir = path.join(bucketDir, 'issues');
  const ledgerFile = path.join(bucketDir, 'issues.json');
  let ledger;
  try {
    ledger = readLedger(ledgerFile);
  } catch (error) {
    exitDataError(error);
  }

  const hits = parseHits(fs.readFileSync(reportFile, 'utf8'));
  try {
    checkWhitelist(hits);
  } catch (error) {
    exitDataError(error);
  }
  // 先构造全量、再落盘：构造全过之后才建目录写文件，所以超限这类构造期失败一份草稿都留不下。
  let steps;
  try {
    steps = planSteps(slug, hits, ledger, opts.force);
  } catch (error) {
    exitDataError(error);
  }

  const created = commitSteps(issuesDir, ledgerFile, ledger, stampOf(new Date()), reportFile, steps);
  process.exit(created ? 1 : 0);
}

module.exports = {
  USAGE, URL_LIMIT, parseArgs, latestReportFile, parseHits, fingerprintOf, titleOf, bodyOf, urlOf, repoSlugOf,
  stampOf, writeDraft, draftTextOf, readLedger, writeLedger, checkWhitelist, slugOf, renderValue, TEXT_LIMIT,
};

if (require.main === module) main();
