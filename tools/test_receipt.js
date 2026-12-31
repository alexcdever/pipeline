#!/usr/bin/env node
// test_receipt —— 全量验证回执与周期状态（TESTING.md「进入共享主干前的验证与全量回执」）。
// v2.0：回执只能由真实执行产生（run），没有手写 write；选跑的回执不可用。
// 用法:
//   node tools/test_receipt.js run --repo <root> --command "<全量命令>" [--static "<静态命令>"]... [--ref <ref>] [--timeout-seconds N]
//   node tools/test_receipt.js verify --repo <root> [--command "<命令>"] [--ref <ref>] [--max-age-hours 24]
//   node tools/test_receipt.js status --repo <root> [--ref <main 分支>] [--every 5] [--days 7]
//   node tools/test_receipt.js invalidate --repo <root> [--reason "<文本>"]
// 状态落点: <git-common-dir>/pipeline/{test-receipt.json,main-full.json,receipt.lock}
// 退出码: run 0 成功写回执 / 1 失败（不写）；verify 0 通过 / 1 不通过；status 0 该跑全量 / 1 还没到期；用法错误 2。
const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, statSync, unlinkSync, openSync, closeSync, writeSync } = require('node:fs');
const { join, resolve, relative, isAbsolute } = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const paths = require('./paths');

const LOCK_FILES = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'Cargo.lock', 'go.sum', 'poetry.lock', 'uv.lock', 'requirements.txt'];

function flagValues(name) {
  const out = [];
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--' + name) {
      if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new Error('--' + name + ' 缺少值');
      out.push(argv[i + 1]);
      i++;
    }
  }
  return out;
}
function arg(name, def) {
  const vals = flagValues(name);
  return vals.length ? vals[vals.length - 1] : def;
}
function knownArgs(cmd) {
  const allowed = new Set(['--repo']);
  if (cmd === 'run') ['--command', '--static', '--ref', '--timeout-seconds'].forEach((a) => allowed.add(a));
  if (cmd === 'verify') ['--command', '--ref', '--max-age-hours'].forEach((a) => allowed.add(a));
  if (cmd === 'status') ['--ref', '--every', '--days'].forEach((a) => allowed.add(a));
  if (cmd === 'invalidate') allowed.add('--reason');
  // 每个开关都带一个值：认出一个就把它后面那个值跳过。
  const argv = process.argv.slice(3);
  for (let i = 0; i < argv.length; i++) {
    if (!allowed.has(argv[i])) return argv[i];
    i++;
  }
  return null;
}
function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(String(r.stderr || r.stdout || 'git failed').trim().split('\n')[0]);
  return String(r.stdout).trim();
}
function normRef(repo, ref) {
  if (!ref) return null;
  if (ref.startsWith('refs/') || ref === 'HEAD') return ref;
  try { git(repo, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + ref]); return 'refs/heads/' + ref; } catch { return ref; }
}
function envInfo(repo) {
  const files = [];
  const parts = [];
  for (const f of LOCK_FILES) {
    try {
      const content = git(repo, ['show', 'HEAD:' + f]);
      files.push(f);
      parts.push(f + '\n' + crypto.createHash('sha256').update(content).digest('hex'));
    } catch { /* 这个项目没有该锁文件 */ }
  }
  return {
    host: os.hostname(),
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    lockfiles: files,
    fingerprint: crypto.createHash('sha256').update(parts.join('\n')).digest('hex'),
  };
}
function writeAtomic(file, obj) {
  const tmp = file + '.' + process.pid + '.tmp';
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  renameSync(tmp, file);
}
function readJson(file) {
  if (!existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return { _bad: true }; }
}
function lockFile(file) {
  const now = Date.now();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(file, 'wx');
      writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
      closeSync(fd);
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let stale = false;
      try { stale = now - statSync(file).mtimeMs > 2 * 3600 * 1000; } catch { stale = true; }
      if (stale) { try { unlinkSync(file); } catch {} continue; }
      return false;
    }
  }
  return false;
}
function isMainRef(ref) { return ref === 'refs/heads/main' || ref === 'refs/heads/master'; }

function charterOf(repo) {
  let text;
  try { text = readFileSync(join(repo, 'AGENTS.md'), 'utf8'); } catch { return { error: '找不到 AGENTS.md 的测试章程' }; }
  const m = /^##[ \t]*测试[ \t]*$/m.exec(text);
  if (!m) return { error: '找不到测试章程（AGENTS.md「测试」节）' };
  const rest = text.slice(m.index + m[0].length);
  const next = /^##[ \t]/m.exec(rest);
  const sec = next ? rest.slice(0, next.index) : rest;
  const fullLine = /^[ \t]*-[ \t]*全量集合[：:][ \t]*(.*)$/m.exec(sec)?.[1];
  const statLines = [...sec.matchAll(/^[ \t]*-[ \t]*静态检查[：:][ \t]*(.*)$/gm)].map((x) => x[1].trim());
  if (!statLines.length) return { error: '章程缺少静态检查字段（没有就写「无静态检查」）' };
  const statics = [];
  for (const line of statLines) {
    if (line === '无静态检查') continue;
    const commands = [...line.matchAll(/`([^`]+)`/g)].map((x) => x[1]);
    if (!commands.length) return { error: '静态检查字段的命令缺少反引号' };
    statics.push(...commands);
  }
  if ((statLines.includes('无静态检查') && statics.length) || statics.includes('无静态检查')) return { error: '静态检查不能同时写命令与无静态检查' };
  if (!fullLine) return { error: '章程缺少全量集合命令' };
  const dirHit = /（从[ \t]*`?([^`）]+?)`?[ \t]*(?:跑|运行)/.exec(fullLine);
  let dir = (dirHit ? dirHit[1] : '.').trim();
  if (/^(?:仓库根|仓库根目录|根目录)$/.test(dir)) dir = '.';
  if (/^(?:[\\/]|[A-Za-z]:)/.test(dir)) return { error: '全量集合运行目录必须是仓库内的相对路径' };
  const absRepo = resolve(repo);
  const absDir = resolve(absRepo, dir);
  const rel = relative(absRepo, absDir);
  if (rel.startsWith('..') || isAbsolute(rel)) return { error: '全量集合运行目录越出仓库' };
  dir = rel || '.';
  const commandsText = fullLine.split('（从')[0];
  const full = [...commandsText.matchAll(/`([^`]+)`/g)].map((x) => x[1]);
  if (!full.length) return { error: '章程全量集合缺少反引号命令' };
  return { full: full.join(' && '), statics, dir };
}

function matchesStatics(actual, expected) {
  return actual.length === expected.length && actual.every((cmd, i) => cmd === expected[i]);
}

function cmdRun(repo, stateDir) {
  const command = arg('command');
  if (!command) throw new Error('run 需要 --command "<全量命令>"');
  const statics = flagValues('static');
  const timeoutSec = Number(arg('timeout-seconds', '0')) || 0;
  const receiptFile = join(stateDir, 'test-receipt.json');
  const mainFile = join(stateDir, 'main-full.json');
  const lock = join(stateDir, 'receipt.lock');
  // 回执必须绑定项目测试章程的全量命令与静态检查命令：局部测试、子集命令不能签发全量回执。
  const charter = charterOf(repo);
  if (!charter || charter.error || !charter.full) {
    console.error((charter && charter.error) || '找不到测试章程（AGENTS.md「测试」节）的全量集合命令，不能签发全量回执');
    process.exit(2);
  }
  if (command !== charter.full) {
    console.error('--command 与章程全量集合命令不一致；回执只认章程全量命令：' + charter.full);
    process.exit(2);
  }
  if (charter.statics.length) {
    if (!matchesStatics(statics, charter.statics)) {
      console.error('--static 按顺序逐条传章程静态检查命令原文：' + charter.statics.join('、'));
      process.exit(2);
    }
  } else if (statics.length) {
    console.error('章程记「无静态检查」，不接受 --static');
    process.exit(2);
  }
  if (!lockFile(lock)) {
    console.error('另一个全量验证正在写回执（锁在 ' + lock + '）');
    process.exit(1);
  }
  let result;
  try {
    // 开跑先作废上一份回执：中途失败或被杀，都不能留下旧绿。
    try { unlinkSync(receiptFile); } catch {}
    const status = git(repo, ['status', '--porcelain']);
    if (status) throw new Error('工作区不干净，不能跑全量回执：' + status.split('\n')[0]);
    const commit = git(repo, ['rev-parse', 'HEAD']);
    const curBranch = git(repo, ['symbolic-ref', '-q', '--short', 'HEAD']);
    const ref = normRef(repo, arg('ref') || ('refs/heads/' + curBranch));
    if (ref.startsWith('refs/heads/')) {
      if (curBranch !== ref.slice('refs/heads/'.length)) throw new Error('要签发回执的 ref（' + ref + '）与当前检出分支（' + curBranch + '）不一致');
      if (git(repo, ['rev-parse', ref]) !== commit) throw new Error('ref 尖端与 HEAD 不一致');
    } else if (ref !== 'HEAD' && git(repo, ['rev-parse', ref]) !== commit) {
      throw new Error('ref 尖端与 HEAD 不一致');
    }
    const tree = git(repo, ['rev-parse', 'HEAD^{tree}']);
    const env = envInfo(repo);
    const startedAt = new Date().toISOString();
    const t0 = Date.now();
    const logsDir = join(os.tmpdir(), 'pipeline-receipt-logs');
    mkdirSync(logsDir, { recursive: true });
    const logFile = join(logsDir, 'full-' + Date.now() + '-' + process.pid + '.log');
    const runs = [];
    let logText = '';
    const runOne = (label, cmd) => {
      const r = spawnSync(cmd, { cwd: join(repo, charter.dir), shell: true, encoding: 'utf8', timeout: timeoutSec > 0 ? timeoutSec * 1000 : undefined, maxBuffer: 64 * 1024 * 1024 });
      const out = (r.stdout || '') + (r.stderr || '');
      logText += '===== ' + label + ': ' + cmd + ' =====\n' + out + '\n[exit ' + (r.status === null ? 'null' : r.status) + ']\n';
      runs.push({ label, command: cmd, exit: r.status, signal: r.signal || null, timedOut: !!(r.error && r.error.code === 'ETIMEDOUT') });
      return r.status === 0 && !(r.error && r.error.code === 'ETIMEDOUT');
    };
    let ok = runOne('full', command);
    for (let i = 0; i < statics.length; i++) if (!runOne('static-' + (i + 1), statics[i])) ok = false;
    writeFileSync(logFile, logText, 'utf8');
    const seconds = Math.round((Date.now() - t0) / 100) / 10;
    const afterHead = git(repo, ['rev-parse', 'HEAD']);
    const afterTree = git(repo, ['rev-parse', 'HEAD^{tree}']);
    const afterStatus = git(repo, ['status', '--porcelain']);
    const drifted = afterHead !== commit || afterTree !== tree || !!afterStatus;
    const finishedAt = new Date().toISOString();
    if (!ok || drifted) {
      const failure = { schema: 1, ref, commit, tree, finishedAt, host: env.host, seconds, log: logFile, runs, reason: !ok ? '命令失败或超时' : '测试期间代码状态漂移或工作区变脏' };
      if (isMainRef(ref)) {
        const prev = readJson(mainFile) || {};
        writeAtomic(mainFile, { ...prev, schema: 1, ref, lastFailure: failure });
      }
      result = { ok: false, reason: failure.reason, runs, log: logFile, seconds };
      process.exitCode = 1;
    } else {
      const receipt = {
        schema: 2, scope: 'full', status: 'passed', exit: 0,
        repo: stateDir, ref, branch: ref.replace(/^refs\/heads\//, ''),
        commit, tree, host: env.host, platform: env.platform, arch: env.arch, node: env.node,
        lockfiles: env.lockfiles, fingerprint: env.fingerprint,
        commands: { full: command, static: statics, cwd: charter.dir },
        startedAt, finishedAt, seconds, runs, log: logFile,
      };
      writeAtomic(receiptFile, receipt);
      if (isMainRef(ref)) {
        writeAtomic(mainFile, { schema: 1, ref, lastFull: { commit, tree, finishedAt, host: env.host }, lastFailure: null });
      }
      result = { ok: true, receiptPath: receiptFile, receipt };
      process.exitCode = 0;
    }
  } catch (e) {
    console.error(e.message);
    result = { ok: false, error: e.message };
    process.exitCode = 1;
  } finally {
    try { unlinkSync(lock); } catch {}
  }
  console.log(JSON.stringify(result, null, 2));
}

function cmdVerify(repo, stateDir) {
  const receiptFile = join(stateDir, 'test-receipt.json');
  const maxAgeHours = Number(arg('max-age-hours', '24'));
  const wantCommand = arg('command');
  let wantRef = arg('ref') ? normRef(repo, arg('ref')) : null;
  if (!wantRef) {
    let cur = null;
    try { cur = git(repo, ['symbolic-ref', '-q', '--short', 'HEAD']); } catch {}
    if (!cur) { console.error('当前不在分支上（detached HEAD），verify 需要 --ref'); process.exit(2); }
    wantRef = 'refs/heads/' + cur;
  }
  const reasons = [];
  const receipt = readJson(receiptFile);
  if (!receipt) reasons.push('没有回执文件');
  else if (receipt._bad) reasons.push('回执不是合法 JSON');
  else {
    if (receipt.schema !== 2) reasons.push('回执 schema 不是 2');
    if (receipt.scope !== 'full') reasons.push('回执不是全量范围（选跑不能出回执）');
    if (receipt.status !== 'passed' || receipt.exit !== 0) reasons.push('回执不是通过状态');
    let head = null; let tree = null; let status = '';
    try { head = git(repo, ['rev-parse', 'HEAD']); tree = git(repo, ['rev-parse', 'HEAD^{tree}']); status = git(repo, ['status', '--porcelain']); } catch (e) { reasons.push('读不到仓库状态：' + e.message); }
    if (head && receipt.commit !== head) reasons.push('HEAD 与回执 commit 不一致（回执 ' + receipt.commit + '，现在 ' + head + '）');
    if (tree && receipt.tree !== tree) reasons.push('HEAD^{tree} 与回执 tree 不一致');
    if (status) reasons.push('工作区不干净：' + status.split('\n')[0]);
    const env = envInfo(repo);
    if (receipt.host !== env.host) reasons.push('host 不一致（回执 ' + receipt.host + '，现在 ' + env.host + '）');
    if (receipt.platform !== env.platform || receipt.arch !== env.arch) reasons.push('平台或架构不一致');
    if (receipt.node !== env.node) reasons.push('node 版本不一致');
    if (receipt.fingerprint !== env.fingerprint) reasons.push('依赖锁文件指纹与回执不一致');
    if (!receipt.commands || typeof receipt.commands.full !== 'string' || !receipt.commands.full) reasons.push('回执缺少 commands.full');
    if (!Array.isArray(receipt.runs) || receipt.runs.length === 0) reasons.push('回执缺少执行记录 runs');
    else {
      const cmds = receipt.commands || {};
      const expected = [{ label: 'full', command: cmds.full }];
      if (Array.isArray(cmds.static)) cmds.static.forEach((c, i) => expected.push({ label: 'static-' + (i + 1), command: c }));
      if (receipt.runs.length !== expected.length) reasons.push('runs 条数与应执行的命令数不一致');
      for (let i = 0; i < Math.min(expected.length, receipt.runs.length); i++) {
        const e = expected[i];
        const got = receipt.runs[i];
        if (!got || got.label !== e.label) reasons.push('runs 第 ' + (i + 1) + ' 条应是 ' + e.label);
        else if (e.command && got.command !== e.command) reasons.push(e.label + ' 的命令与 commands 不一致');
        else if (got.exit !== 0 || got.timedOut || got.signal) reasons.push(e.label + ' 没有成功退出');
      }
    }
    const charter = charterOf(repo);
    if (!charter || charter.error || !charter.full) reasons.push((charter && charter.error) || '无法核对测试章程');
    else {
      if ((receipt.commands && receipt.commands.cwd ? receipt.commands.cwd : '.') !== charter.dir) reasons.push('运行目录与测试章程不一致');
      if (receipt.commands && receipt.commands.full !== charter.full) reasons.push('全量命令与测试章程不一致');
      const st = receipt.commands && Array.isArray(receipt.commands.static) ? receipt.commands.static : [];
      if (charter.statics.length) {
        if (!matchesStatics(st, charter.statics)) reasons.push('静态检查命令与测试章程不一致');
      } else if (st.length) reasons.push('章程记无静态检查，但回执带静态检查命令');
    }
    if (wantCommand && receipt.commands && receipt.commands.full !== wantCommand) reasons.push('全量命令与回执不一致');
    if (wantRef) {
      if (receipt.ref !== wantRef) reasons.push('ref 与回执不一致（回执 ' + receipt.ref + '，现在 ' + wantRef + '）');
      try { const tip = git(repo, ['rev-parse', wantRef]); if (tip !== receipt.commit) reasons.push('要推的 ref 尖端与回执 commit 不一致'); } catch (e) { reasons.push('解析不了 ref ' + wantRef + '：' + e.message); }
    }
    const fin = Date.parse(receipt.finishedAt || '');
    const start = Date.parse(receipt.startedAt || '');
    if (!Number.isFinite(fin) || !Number.isFinite(start)) reasons.push('时间戳不可解析');
    else {
      if (start > fin) reasons.push('startedAt 晚于 finishedAt');
      if (fin - Date.now() > 5 * 60 * 1000) reasons.push('finishedAt 在未来');
      if (!(maxAgeHours > 0)) reasons.push('--max-age-hours 必须是正数');
      else if (Date.now() - fin > maxAgeHours * 3600 * 1000) reasons.push('回执已超过 ' + maxAgeHours + ' 小时');
    }
  }
  const ok = reasons.length === 0;
  console.log(JSON.stringify({ ok, receiptPath: receiptFile, reasons, receipt: receipt || null }, null, 2));
  process.exitCode = ok ? 0 : 1;
}

function cmdStatus(repo, stateDir) {
  const mainFile = join(stateDir, 'main-full.json');
  const every = Number(arg('every', '5'));
  const days = Number(arg('days', '7'));
  const ref = normRef(repo, arg('ref') || 'main');
  const out = { due: false, paused: false, ref, every, days, reasons: [] };
  let head;
  try { head = git(repo, ['rev-parse', ref]); } catch { head = git(repo, ['rev-parse', 'HEAD']); out.ref = 'HEAD'; }
  out.commit = head;
  const state = readJson(mainFile);
  if (!state || state._bad) { out.due = true; out.reasons.push('还没有全量记录（首次即到期）'); }
  else {
    const last = state.lastFull;
    if (last && last.commit) {
      try {
        const isAnc = spawnSync('git', ['-C', repo, 'merge-base', '--is-ancestor', last.commit, head]).status === 0;
        if (!isAnc) { out.due = true; out.reasons.push('上次全量的提交不在当前历史上'); }
        else {
          const merges = Number(git(repo, ['rev-list', '--first-parent', '--merges', '--count', last.commit + '..' + head]));
          out.mergesSinceLastFull = merges;
          if (merges >= every) { out.due = true; out.reasons.push('距上次全量已有 ' + merges + ' 次合并（阈值 ' + every + '）'); }
        }
      } catch { out.due = true; out.reasons.push('算不出距上次全量的合并数'); }
      const ft = Date.parse(last.finishedAt || '');
      if (!Number.isFinite(ft)) { out.due = true; out.reasons.push('上次全量时间不可解析'); }
      else {
        const ageDays = (Date.now() - ft) / 86400000;
        out.daysSinceLastFull = Math.round(ageDays * 100) / 100;
        out.lastFull = { commit: last.commit, finishedAt: last.finishedAt, host: last.host || null };
        if (ageDays >= days) { out.due = true; out.reasons.push('距上次全量已 ' + out.daysSinceLastFull + ' 天（阈值 ' + days + ' 天）'); }
      }
    } else { out.due = true; out.reasons.push('还没有成功的全量记录'); }
    if (state.lastFailure) {
      const lf = state.lastFailure;
      const lastOk = state.lastFull ? Date.parse(state.lastFull.finishedAt || '') : 0;
      if (Date.parse(lf.finishedAt || '') > lastOk) {
        out.paused = true; out.due = true;
        out.lastFailure = { commit: lf.commit, finishedAt: lf.finishedAt, reason: lf.reason || null };
        out.reasons.push('最近一次全量失败：暂停合并，直到最新主线全量通过');
      }
    }
  }
  if (!out.due) out.reasons.push('未到期');
  console.log(JSON.stringify(out, null, 2));
  process.exitCode = out.due ? 0 : 1;
}

function cmdInvalidate(repo, stateDir) {
  const receiptFile = join(stateDir, 'test-receipt.json');
  let removed = false;
  if (existsSync(receiptFile)) { unlinkSync(receiptFile); removed = true; }
  console.log(JSON.stringify({ ok: true, invalidated: removed, reason: arg('reason', null), receiptPath: receiptFile }, null, 2));
  process.exitCode = 0;
}

function main() {
  const cmd = process.argv[2];
  const repo = arg('repo');
  if (!cmd || !['run', 'verify', 'status', 'invalidate'].includes(cmd) || !repo) {
    console.error('usage: node tools/test_receipt.js <run|verify|status|invalidate> --repo <root> [...]');
    process.exit(2);
  }
  const unknown = knownArgs(cmd);
  if (unknown) { console.error('识别不了的参数：' + unknown); process.exit(2); }
  const root = resolve(repo);
  if (!existsSync(root)) { console.error('仓库目录不存在：' + root); process.exit(2); }
  if (cmd === 'run' && !arg('command')) {
    console.error('run 需要 --command "<全量命令>"');
    process.exit(2);
  }
  let stateDir;
  try { stateDir = paths.projectDir(root); } catch (e) { console.error('不是 git 仓库：' + root + '（' + e.message + '）'); process.exit(2); }
  mkdirSync(stateDir, { recursive: true });
  if (cmd === 'run') cmdRun(root, stateDir);
  else if (cmd === 'verify') cmdVerify(root, stateDir);
  else if (cmd === 'status') cmdStatus(root, stateDir);
  else cmdInvalidate(root, stateDir);
}

main();