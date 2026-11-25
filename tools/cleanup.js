#!/usr/bin/env node
// cleanup —— 第 7 步保序清场。每步读回校验，中途失败报「停在第几步 + 现场」。
// 用法: node tools/cleanup.js --repo <主工作树根> --id <id> [--kill-pids <n,n,...>] [--apply]
// 不带 --apply = dry-run：只输出计划与现状。
const { spawnSync } = require('node:child_process');
const { existsSync, readFileSync, writeFileSync, readdirSync, unlinkSync } = require('node:fs');
const { join, resolve } = require('node:path');

function arg(n, def) { const i = process.argv.indexOf('--' + n); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def; }
const repo = arg('repo');
const id = arg('id');
const apply = process.argv.includes('--apply');
const killPids = (arg('kill-pids','') || '').split(',').map(s=>parseInt(s,10)).filter(Boolean);
if (!repo || !id) { console.error('usage: --repo <root> --id <id> [--kill-pids n,n] [--apply]'); process.exit(2); }
function git(dir, a) { const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8' }); return r.status === 0 ? r.stdout : ''; }
const wt = join(repo, '.worktrees', id);
const commonDir = git(repo, ['rev-parse','--git-common-dir']).trim() || join(repo, '.git');
const excludePath = join(commonDir, 'info', 'exclude');
const steps = [];

// 0) dry-run 计划
if (!apply) {
  console.log(JSON.stringify({ mode:'dry-run', worktree:wt, id,
    plan:['stop-processes(--kill-pids)','take-info-exclude-lines','remove-junctions','git worktree remove --force','git branch -D','remove-info-exclude-lines','report'] }, null, 2));
  process.exit(0);
}

// 1) 停进程（若给了 PID）
if (killPids.length) {
  for (const p of killPids) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/T','/F','/PID',String(p)]);
    else try { process.kill(-p, 'SIGKILL'); } catch { try { process.kill(p,'SIGKILL'); } catch {} }
  }
  steps.push({ step:'stop-processes', pids:killPids, ok:true });
} else steps.push({ step:'stop-processes', skipped:'no --kill-pids; 契约要求先停进程再删树，未给 PID 时由主代理按第 6 步处理' });

// 2) 取出本任务 info/exclude 条目（task.md 记的路径，含 <id>）
let excludeLines = [];
if (existsSync(excludePath)) {
  const lines = readFileSync(excludePath,'utf8').split(/\r?\n/);
  excludeLines = lines.filter(l => l.trim() && !l.trim().startsWith('#') && l.includes(id));
  steps.push({ step:'take-info-exclude-lines', found:excludeLines });
}

// 3) 摘 junction / symlink（Windows dir /AL；POSIX find -type l）
const links = [];
if (existsSync(wt)) {
  if (process.platform === 'win32') {
    const out = spawnSync('cmd', ['/c','dir','/AL','/S','/B', wt], { encoding:'utf8' }).stdout;
    for (const l of out.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)) links.push(l);
  } else {
    const out = spawnSync('find', [wt,'-maxdepth','3','-type','l'], { encoding:'utf8' }).stdout;
    for (const l of out.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)) links.push(l);
  }
}
const linkResults = [];
for (const l of links) {
  let ok = false;
  if (process.platform === 'win32') { const r = spawnSync('cmd',['/c','rmdir',l]); ok = !existsSync(l); }
  else { try { unlinkSync(l); ok = !existsSync(l); } catch { ok = !existsSync(l); } }
  linkResults.push({ link:l, removed: ok });
}
steps.push({ step:'remove-junctions', links: linkResults });

// 4) worktree remove --force
const rm = spawnSync('git', ['worktree','remove','--force', wt], { cwd: repo, encoding:'utf8' });
steps.push({ step:'worktree-remove', ok: rm.status === 0, stderr: rm.stderr });

// 5) branch -D
const bd = spawnSync('git', ['branch','-D', id], { cwd: repo, encoding:'utf8' });
steps.push({ step:'branch-delete', ok: bd.status === 0, stderr: bd.stderr });

// 6) 删 info/exclude 条目
let excludeRemoved = [];
if (existsSync(excludePath) && excludeLines.length) {
  const keep = readFileSync(excludePath,'utf8').split(/\r?\n/).filter(l => !excludeLines.includes(l));
  writeFileSync(excludePath, keep.join('\n'), 'utf8');
  excludeRemoved = excludeLines;
  steps.push({ step:'remove-info-exclude-lines', removed: excludeRemoved });
}

// 7) 读回校验
const stillRegistered = git(repo,['worktree','list','--porcelain']).includes(wt);
const stillDir = existsSync(wt);
const stillBranch = git(repo,['branch','--list',id]).trim() === id;
const verdict = (!stillRegistered && !stillDir && !stillBranch) ? 'clean' : 'incomplete';
console.log(JSON.stringify({ verdict, id, steps, verify:{registered:stillRegistered, dirExists:stillDir, branchExists:stillBranch} }, null, 2));
process.exit(verdict === 'clean' ? 0 : 1);
