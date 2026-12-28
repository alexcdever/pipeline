#!/usr/bin/env node
// residual_scan —— 「恢复」四发现源盘点（契约「.pipeline/」一节）。只输出判定表，不处置。
// 用法: node tools/residual_scan.js --repo <主工作树根> [--id <任务标识>]
// 输出: { sources, hits: [{source, id, evidence}], verdict }
const { spawnSync } = require('node:child_process');
const { readdirSync, readFileSync, existsSync } = require('node:fs');
const { join, isAbsolute } = require('node:path');

function arg(n, def) { const i = process.argv.indexOf('--' + n); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def; }
const repo = arg('repo');
const filterId = arg('id');
if (!repo) { console.error('usage: --repo <main worktree root> [--id <id>]'); process.exit(2); }
function git(dir, a) { const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8' }); return r.status === 0 ? r.stdout : ''; }
function commonDir() {
  const out = git(repo, ['rev-parse', '--git-common-dir']).trim();
  if (!out) return join(repo, '.git');
  return isAbsolute(out) ? out : join(repo, out);
}

const hits = [];
// 1) git worktree list 登记条目
const wtList = git(repo, ['worktree', 'list', '--porcelain']);
for (const block of wtList.split(/\n\n/)) {
  const m = /worktree\s+(.+)/.exec(block);
  if (m) {
    const p = m[1].trim();
    const id = /\.worktrees[\\\/]([^\\\/]+)$/.exec(p)?.[1];
    if (id && (!filterId || id === filterId)) hits.push({ source: 'registration', id, evidence: p });
  }
}
// 2) .worktrees/ 实际目录
const wtRoot = join(repo, '.worktrees');
if (existsSync(wtRoot)) {
  for (const n of readdirSync(wtRoot, { withFileTypes: true })) {
    if (n.isDirectory() && (!filterId || n.name === filterId)) hits.push({ source: 'directory', id: n.name, evidence: join(wtRoot, n.name) });
  }
}
// 3) git branch --list 扫 <id> 形态分支（短标识、非主分支）
const main = git(repo, ['symbolic-ref', '--short', 'HEAD']).trim();
for (const b of git(repo, ['branch', '--format=%(refname:short)']).split(/\r?\n/).map(s=>s.trim()).filter(Boolean)) {
  if (b === main) continue;
  if (/^[a-z0-9][a-z0-9-]*$/.test(b) && (!filterId || b === filterId)) hits.push({ source: 'branch', id: b, evidence: b });
}
// 4) info/exclude 带任务标识的条目：认「上一行有 # pipeline:<id> 注释」的条目，
//    以及 id 能对上未关闭任务（worktree 登记/目录/分支）的旧式条目；其余的算项目自己的条目。
const ex = join(commonDir(), 'info', 'exclude');
const unrelated = [];
if (existsSync(ex)) {
  const known = new Set(hits.map((h) => h.id));
  let markedId = null;
  for (const line of readFileSync(ex, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t) { markedId = null; continue; }
    const marker = /^#\s*pipeline:([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(t);
    if (marker) { markedId = marker[1]; continue; }
    if (t.startsWith('#')) continue;
    const m = /([a-z0-9][a-z0-9-]+)/.exec(t);
    const id = markedId || (m && known.has(m[1]) ? m[1] : null);
    if (!id) { unrelated.push(t); continue; }
    if (!filterId || id === filterId) hits.push({ source: 'info-exclude', id, evidence: t });
  }
}
const byId = {};
for (const h of hits) (byId[h.id] ||= []).push(h);
console.log(JSON.stringify({ filterId: filterId || null, hits, byId, unrelated, verdict: hits.length ? 'residual-found' : 'clean' }, null, 2));
