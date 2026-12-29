#!/usr/bin/env node
// structure_tools —— 把结构判据的三个工具（crapper / dryer / mutator）并排装进 <worktree>/.pipeline/tools/。
// 用法: node tools/structure_tools.js --worktree <worktree 路径> [--update] [--source <同机已有克隆的父目录>]
//   --source: 不联网，从本地已有的克隆（该目录下含 crapper/、dryer/、mutator/ 三个仓库）复制过来；
//             .venv 里 editable 安装的绝对路径会改写到新位置，来源目录与提交号会记进输出。
// 输出: JSON { target, tools: [{name,url,dir,commit,reusedFrom?,venvPathsRewritten?}], errors }
// 退出码: 0 成功 / 1 有仓库失败 / 2 用法错误
const { spawnSync } = require('node:child_process');
const {
  existsSync, mkdirSync, cpSync, readdirSync, readFileSync, writeFileSync, statSync, rmSync,
} = require('node:fs');
const { join, resolve } = require('node:path');

const REPOS = [
  { name: 'crapper', url: 'https://github.com/unclebob/crapper.git' },
  { name: 'dryer', url: 'https://github.com/unclebob/dryer.git' },
  { name: 'mutator', url: 'https://github.com/unclebob/mutator.git' },
];

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : def;
}
function git(dir, args) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(String(r.stderr || r.stdout || 'git failed').trim().split('\n')[0]);
  return String(r.stdout).trim();
}

// 把 .venv 里指向旧位置的 editable 路径与脚本 shebang 改写指向新目录
function rewriteVenv(dir, fromDir) {
  const venv = join(dir, '.venv');
  if (!existsSync(venv)) return 0;
  let n = 0;
  const rewriteFile = (f) => {
    let buf;
    try { buf = readFileSync(f); } catch { return; }
    if (buf.includes(0)) return; // 二进制跳过
    const s = buf.toString('utf8');
    if (!s.includes(fromDir)) return;
    writeFileSync(f, s.split(fromDir).join(dir), 'utf8');
    n++;
  };
  for (const lib of ['lib', 'Lib']) {
    const libDir = join(venv, lib);
    if (!existsSync(libDir)) continue;
    for (const py of readdirSync(libDir)) {
      const site = join(libDir, py, 'site-packages');
      if (!existsSync(site)) continue;
      for (const f of readdirSync(site)) if (f.endsWith('.pth')) rewriteFile(join(site, f));
    }
  }
  const binDir = join(venv, process.platform === 'win32' ? 'Scripts' : 'bin');
  if (existsSync(binDir)) {
    for (const f of readdirSync(binDir)) {
      try { if (statSync(join(binDir, f)).isFile()) rewriteFile(join(binDir, f)); } catch {}
    }
  }
  return n;
}

function main() {
  const wt = arg('worktree');
  const update = process.argv.includes('--update');
  const sourceArg = arg('source');
  if (!wt) {
    console.error('usage: node tools/structure_tools.js --worktree <worktree path> [--update] [--source <dir>]');
    process.exit(2);
  }
  const root = resolve(wt);
  if (!existsSync(root)) {
    console.error('worktree 不存在：' + root);
    process.exit(2);
  }
  const source = sourceArg ? resolve(sourceArg) : null;
  if (source && !existsSync(source)) {
    console.error('--source 目录不存在：' + source);
    process.exit(2);
  }
  const target = join(root, '.pipeline', 'tools');
  mkdirSync(target, { recursive: true });
  const out = { target, tools: [], errors: [] };
  for (const repo of REPOS) {
    const dir = join(target, repo.name);
    try {
      let reusedFrom = null;
      let rewritten = 0;
      if (!existsSync(join(dir, '.git'))) {
        if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
        if (source) {
          const src = join(source, repo.name);
          if (!existsSync(join(src, '.git'))) throw new Error('--source 下没有 ' + repo.name + ' 的克隆');
          cpSync(src, dir, { recursive: true, dereference: false, verbatimSymlinks: true });
          rewritten = rewriteVenv(dir, src);
          reusedFrom = src;
        } else {
          git(target, ['clone', '--quiet', repo.url, dir]);
        }
      } else if (update) {
        git(dir, ['fetch', '--quiet', 'origin']);
        const branch = git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
        git(dir, ['reset', '--hard', 'origin/' + branch]);
      }
      const item = { name: repo.name, url: repo.url, dir, commit: git(dir, ['rev-parse', 'HEAD']) };
      if (reusedFrom) { item.reusedFrom = reusedFrom; item.venvPathsRewritten = rewritten; }
      out.tools.push(item);
    } catch (e) {
      out.errors.push({ name: repo.name, error: e.message });
    }
  }
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.errors.length ? 1 : 0);
}

module.exports = { rewriteVenv, REPOS };

if (require.main === module) main();
