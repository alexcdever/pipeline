#!/usr/bin/env node
// cleanup —— 第 7 步保序清场。每步读回校验，中途失败报「停在第几步 + 现场」。
// 用法: node tools/cleanup.js --repo <主工作树根> --id <id> [--kill-pids <n,n,...>] [--apply]
// 不带 --apply = dry-run：只输出计划与现状。
const { spawnSync } = require('node:child_process');
const { existsSync, readFileSync, writeFileSync, readdirSync, lstatSync, unlinkSync } = require('node:fs');
const { join, resolve, isAbsolute } = require('node:path');

// 只收 worktree 自己的链接：碰到链接（Windows 上 junction 在 lstat 里同样算 symbolic link）
// 就记下并不再往下走——绝不顺着 node_modules 这类指向主树/共享目录的链接进去摘主树的内部链接。
function collectLinks(root, maxDepth = 3) {
  const out = [];
  const walk = (dir, depth) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = join(dir, e.name);
      let st;
      try { st = lstatSync(p); } catch { continue; }
      if (st.isSymbolicLink()) { out.push(p); continue; }
      if (st.isDirectory() && depth < maxDepth) walk(p, depth + 1);
    }
  };
  walk(root, 1);
  return out;
}

function main() {
  function arg(n, def) { const i = process.argv.indexOf('--' + n); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def; }
  const repo = arg('repo');
  const id = arg('id');
  const apply = process.argv.includes('--apply');
  const killPids = (arg('kill-pids', '') || '').split(',').map(s => parseInt(s, 10)).filter(Boolean);
  if (!repo || !id) { console.error('usage: --repo <root> --id <id> [--kill-pids n,n] [--apply]'); process.exit(2); }
  function git(dir, a) { const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8' }); return r.status === 0 ? r.stdout : ''; }
  const wt = join(repo, '.worktrees', id);
  const commonDirRaw = git(repo, ['rev-parse', '--git-common-dir']).trim();
  const commonDir = commonDirRaw ? (isAbsolute(commonDirRaw) ? commonDirRaw : resolve(repo, commonDirRaw)) : join(repo, '.git');
  const excludePath = join(commonDir, 'info', 'exclude');
  const steps = [];

  // 0) dry-run 计划
  if (!apply) {
    console.log(JSON.stringify({ mode: 'dry-run', worktree: wt, id,
      plan: ['stop-processes(--kill-pids)', 'take-info-exclude-lines', 'remove-info-exclude-lines', 'remove-junctions', 'git worktree remove --force', 'git branch -D', 'report'] }, null, 2));
    process.exit(0);
  }

  // 1) 停进程（若给了 PID）
  if (killPids.length) {
    for (const p of killPids) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/T', '/F', '/PID', String(p)]);
      else try { process.kill(-p, 'SIGKILL'); } catch { try { process.kill(p, 'SIGKILL'); } catch {} }
    }
    steps.push({ step: 'stop-processes', pids: killPids, ok: true });
  } else steps.push({ step: 'stop-processes', skipped: 'no --kill-pids; 契约要求先停进程再删树，未给 PID 时由主代理按第 6 步处理' });

  // 2) 取出本任务 info/exclude 条目（上一行有 # pipeline:<id> 注释的条目，或路径含 <id> 的旧式条目）
  let excludeLines = [];
  const excludeAll = existsSync(excludePath) ? readFileSync(excludePath, 'utf8').split(/\r?\n/) : null;
  if (excludeAll) {
    const take = new Set();
    let markedId = null;
    for (const line of excludeAll) {
      const t = line.trim();
      if (!t) { markedId = null; continue; }
      const mk = /^#\s*pipeline:([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(t);
      if (mk) { markedId = mk[1]; if (mk[1] === id) take.add(line); continue; }
      if (t.startsWith('#')) continue;
      if (markedId === id || t.includes(id)) take.add(line);
    }
    excludeLines = [...take];
    steps.push({ step: 'take-info-exclude-lines', found: excludeLines });
  }

  // 2b) 删 info/exclude 条目（早于删树：中断时先收簿记，不留会静默屏蔽合法文件的条目）
  if (excludeAll && excludeLines.length) {
    const keep = excludeAll.filter((l) => !excludeLines.includes(l));
    writeFileSync(excludePath, keep.join('\n'), 'utf8');
    steps.push({ step: 'remove-info-exclude-lines', removed: excludeLines });
  }

  // 3) 摘 junction / symlink：Node 遍历，不进入链接内部（不穿 node_modules junction 进主树）
  const links = existsSync(wt) ? collectLinks(wt) : [];
  const linkResults = [];
  for (const l of links) {
    let ok = false;
    if (process.platform === 'win32') { spawnSync('cmd', ['/c', 'rmdir', l]); ok = !existsSync(l); }
    else { try { unlinkSync(l); ok = !existsSync(l); } catch { ok = !existsSync(l); } }
    linkResults.push({ link: l, removed: ok });
  }
  steps.push({ step: 'remove-junctions', links: linkResults });

  // 4) worktree remove --force
  const rm = spawnSync('git', ['worktree', 'remove', '--force', wt], { cwd: repo, encoding: 'utf8' });
  steps.push({ step: 'worktree-remove', ok: rm.status === 0, stderr: rm.stderr });

  // 5) branch -D
  const bd = spawnSync('git', ['branch', '-D', id], { cwd: repo, encoding: 'utf8' });
  steps.push({ step: 'branch-delete', ok: bd.status === 0, stderr: bd.stderr });

  // 6) 读回校验
  const stillRegistered = git(repo, ['worktree', 'list', '--porcelain']).includes(wt);
  const stillDir = existsSync(wt);
  const stillBranch = git(repo, ['branch', '--list', id]).trim() === id;
  const verdict = (!stillRegistered && !stillDir && !stillBranch) ? 'clean' : 'incomplete';
  console.log(JSON.stringify({ verdict, id, steps, verify: { registered: stillRegistered, dirExists: stillDir, branchExists: stillBranch } }, null, 2));
  process.exit(verdict === 'clean' ? 0 : 1);
}

module.exports = { collectLinks };

if (require.main === module) main();
