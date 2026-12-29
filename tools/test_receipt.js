#!/usr/bin/env node
// test_receipt —— 全量测试回执：主树复验通过后写一份，push 前检查核它是否还能代表当前 HEAD。
// 用法:
//   node tools/test_receipt.js write --repo <主工作树根> --command "<章程全量命令原文>" [--exit 0] [--seconds <n>] [--host <名>]
//   node tools/test_receipt.js verify --repo <主工作树根> [--command "<命令>"] [--max-age-hours 24]
// 回执落点: <git-common-dir>/pipeline/test-receipt.json（不提交）
// 退出码: 0 写成/核验通过，1 核验不通过（或工作区不干净不能写），2 用法错误
const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join, resolve, isAbsolute } = require('node:path');
const os = require('node:os');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] !== undefined && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : def;
}
function git(repo, args) {
  const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(String(r.stderr || r.stdout || 'git failed').trim().split('\n')[0]);
  return String(r.stdout).trim();
}
function receiptPath(repo) {
  const raw = git(repo, ['rev-parse', '--git-common-dir']);
  const commonDir = isAbsolute(raw) ? raw : resolve(repo, raw);
  return join(commonDir, 'pipeline', 'test-receipt.json');
}

function main() {
  const cmd = process.argv[2];
  const repo = arg('repo');
  if (!cmd || !['write', 'verify'].includes(cmd) || !repo) {
    console.error('usage: node tools/test_receipt.js <write|verify> --repo <root> [--command <cmd>] [--max-age-hours 24]');
    process.exit(2);
  }
  const root = resolve(repo);
  if (!existsSync(root)) { console.error('仓库目录不存在：' + root); process.exit(2); }
  let p;
  try { p = receiptPath(root); } catch (e) { console.error('不是 git 仓库：' + root + '（' + e.message + '）'); process.exit(2); }

  if (cmd === 'write') {
    const command = arg('command');
    if (!command) { console.error('write 需要 --command "<章程全量命令原文>"'); process.exit(2); }
    const exitCode = Number(arg('exit', '0'));
    if (exitCode !== 0) { console.error('只能为 exit 0 的全量测试写回执（收到 ' + exitCode + '）'); process.exit(2); }
    let head, tree, status;
    try {
      head = git(root, ['rev-parse', 'HEAD']);
      tree = git(root, ['rev-parse', 'HEAD^{tree}']);
      status = git(root, ['status', '--porcelain']);
    } catch (e) { console.error(e.message); process.exit(2); }
    if (status) {
      console.error('工作区不干净（git status --porcelain 非空），不能写回执：\n' + status);
      process.exit(1);
    }
    const receipt = {
      commit: head,
      tree,
      command,
      host: arg('host', os.hostname()),
      finishedAt: arg('at', new Date().toISOString()),
      exit: 0,
    };
    const seconds = arg('seconds');
    if (seconds !== undefined) receipt.seconds = Number(seconds);
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, JSON.stringify(receipt, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify({ ok: true, receiptPath: p, receipt }, null, 2));
    process.exit(0);
  }

  // verify
  const command = arg('command');
  const maxAgeHours = Number(arg('max-age-hours', '24'));
  const reasons = [];
  if (!existsSync(p)) {
    console.log(JSON.stringify({ ok: false, receiptPath: p, reasons: ['没有回执文件'] }, null, 2));
    process.exit(1);
  }
  let receipt;
  try { receipt = JSON.parse(readFileSync(p, 'utf8')); } catch (e) { receipt = null; reasons.push('回执不是合法 JSON'); }
  if (receipt) {
    const head = git(root, ['rev-parse', 'HEAD']);
    const tree = git(root, ['rev-parse', 'HEAD^{tree}']);
    const status = git(root, ['status', '--porcelain']);
    if (receipt.exit !== 0) reasons.push('回执 exit 不是 0');
    if (receipt.commit !== head) reasons.push('HEAD 与回执 commit 不一致（回执 ' + receipt.commit + '，现在 ' + head + '）');
    if (receipt.tree !== tree) reasons.push('HEAD^{tree} 与回执 tree 不一致');
    if (status) reasons.push('工作区不干净：' + status.split('\n')[0]);
    if (command && receipt.command !== command) reasons.push('命令与回执不一致（回执 "' + receipt.command + '"，现在 "' + command + '"）');
    if (!(maxAgeHours > 0)) reasons.push('--max-age-hours 必须是正数');
    else {
      const t = Date.parse(receipt.finishedAt || '');
      if (!Number.isFinite(t)) reasons.push('回执 finishedAt 不可解析');
      else if (Date.now() - t > maxAgeHours * 3600 * 1000) reasons.push('回执已超过 ' + maxAgeHours + ' 小时');
    }
  }
  const ok = reasons.length === 0;
  console.log(JSON.stringify({ ok, receiptPath: p, reasons, receipt }, null, 2));
  process.exit(ok ? 0 : 1);
}

main();
