#!/usr/bin/env node
// wait_check —— 等待判定的确定性状态机（契约「流程」第 4 步）。只做确定性判读，判断都在契约。
// 用法:
//   node tools/wait_check.js --worktree <path> --id <分支名> \
//     --no-progress-min <N> --absolute-min <N> [--dispatched-at <ISO>] [--last-progress <ISO>] \
//     [--pid <n>] [--signals commits,progress,file-mtime|file-mtime] [--extensions-used <0|1|2>]
// 输出 JSON: { verdict, reason, signals, nextCheckISO, noProgressForMin, extensionsUsed }
// verdict: in-progress | stalled-dead | stalled-livelock | absolute-limit
const { spawnSync, execSync } = require('node:child_process');
const { statSync, readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');

function arg(n, def) { const i = process.argv.indexOf('--' + n); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def; }
const worktree = arg('worktree');
const id = arg('id');
const noProgressMin = parseFloat(arg('no-progress-min', '0'));
const absoluteMin = parseFloat(arg('absolute-min', '0'));
const dispatchedAt = arg('dispatched-at') ? new Date(arg('dispatched-at')) : null;
const lastProgress = arg('last-progress') ? new Date(arg('last-progress')) : null;
const pid = arg('pid') ? parseInt(arg('pid'), 10) : null;
const signalsArg = arg('signals', 'commits,progress,file-mtime').split(',').map(s => s.trim());
const extensionsUsed = parseInt(arg('extensions-used', '0'), 10);
const now = new Date();

if (!worktree || !id || !noProgressMin || !absoluteMin) {
  console.error('usage: --worktree <path> --id <branch> --no-progress-min <N> --absolute-min <N>');
  process.exit(2);
}
function git(dir, a) { const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8' }); return r.status === 0 ? r.stdout : ''; }
function tryStat(p) { try { return statSync(p); } catch { return null; } }
function latestMtime(dir, skip) {
  let best = 0;
  let stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let names;
    try { names = readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const n of names) {
      if (n.name === '.git' || n.name === 'node_modules' || (skip && n.isDirectory() && skip(n))) continue;
      const p = join(d, n.name);
      const st = tryStat(p);
      if (!st) continue;
      if (st.isDirectory()) stack.push(p);
      else if (st.mtimeMs > best) best = st.mtimeMs;
    }
  }
  return best;
}

// 三条信号
const sig = {};
if (signalsArg.includes('commits')) {
  sig.commits = git(worktree, ['log', '--oneline', id]).trim().split('\n').filter(Boolean).length;
}
if (signalsArg.includes('progress')) {
  const p = tryStat(join(worktree, '.pipeline', 'progress.md'));
  sig.progressMtime = p ? p.mtime.toISOString() : null;
}
if (signalsArg.includes('file-mtime')) {
  sig.fileMtime = new Date(latestMtime(worktree, n => n.name === '.pipeline' || n.name === '.git')).toISOString();
}

// 进程状态（尽力而为）
let processState = 'unknown';
if (pid) {
  if (process.platform === 'win32') {
    const r = spawnSync('tasklist', ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
    processState = r.stdout && r.stdout.includes('"' + pid + '"') ? 'alive' : 'dead';
  } else {
    try { process.kill(pid, 0); processState = 'alive'; } catch { processState = 'dead'; }
  }
}

// 长静默声明宽限：progress.md 最后一行声明的时长
let declaredGraceMin = 0;
try {
  const lines = readFileSync(join(worktree, '.pipeline', 'progress.md'), 'utf8').trim().split(/\r?\n/);
  const last = lines[lines.length - 1] || '';
  const m = /(\d+(?:\.\d+)?)\s*(min|分钟|minute|hour|小时|h|sec|s|秒)/i.exec(last);
  if (m) {
    const v = parseFloat(m[1]);
    const u = m[2].toLowerCase();
    declaredGraceMin = /hour|小时|h/.test(u) ? v * 60 : /sec|秒|s/.test(u) ? v / 60 : v;
  }
} catch {}

const lastProgressMs = lastProgress ? lastProgress.getTime() : now.getTime();
const noProgressForMin = (now.getTime() - lastProgressMs) / 60000;
const absoluteElapsedMin = dispatchedAt ? (now.getTime() - dispatchedAt.getTime()) / 60000 : Infinity;

// 判定顺序：先绝对上限 → 有进展 → 无进展时长 → 进程状态
let verdict, reason;
if (absoluteElapsedMin >= absoluteMin) {
  verdict = 'absolute-limit'; reason = '绝对上限到期';
} else if (noProgressForMin < noProgressMin) {
  verdict = 'in-progress'; reason = '在无进展时限内';
} else {
  // 无进展时长已到
  if (processState === 'dead') {
    verdict = 'stalled-dead'; reason = '进程不在';
  } else if (processState === 'alive') {
    // 拿不到处理器时间的宿主：文件也不动 + 无进展 → livelock 候选
    verdict = 'stalled-livelock'; reason = extensionsUsed >= 2 ? '进程在、仍无进展、已延长两次' : '进程在、无进展（建议延长或问人类开发者）';
  } else {
    verdict = 'stalled-livelock'; reason = '拿不到进程状态，按无进展处理';
  }
}
// 声明宽限：长静默覆盖到声明时长（不超过无进展时限）
if (verdict !== 'absolute-limit' && declaredGraceMin > 0 && noProgressForMin < Math.min(declaredGraceMin, noProgressMin)) {
  verdict = 'in-progress'; reason = '长静默声明宽限内';
}

// 下次检查：首次在 noProgress/3、≤3min；之后翻倍；越过到期时刻放到期时刻
const firstCheckMin = Math.min(noProgressMin / 3, 3);
const nextCheckMin = Math.min(firstCheckMin * Math.pow(2, extensionsUsed), noProgressMin);
const nextCheck = new Date(now.getTime() + Math.min(nextCheckMin, noProgressMin - noProgressForMin) * 60000);

console.log(JSON.stringify({
  verdict, reason,
  signals: sig, processState,
  declaredGraceMin: Math.round(declaredGraceMin * 10) / 10,
  noProgressForMin: Math.round(noProgressForMin * 10) / 10,
  absoluteElapsedMin: dispatchedAt ? Math.round(absoluteElapsedMin * 10) / 10 : null,
  extensionsUsed,
  nextCheckISO: nextCheck.toISOString()
}, null, 2));
