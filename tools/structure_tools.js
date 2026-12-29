#!/usr/bin/env node
// structure_tools —— 把结构判据的三个工具（crapper / dryer / mutator）并排克隆到 <worktree>/.pipeline/tools/。
// 用法: node tools/structure_tools.js --worktree <worktree 路径> [--update]
// 输出: JSON { target, tools: [{name,url,dir,commit}], errors }；退出码 0 成功 / 1 有失败 / 2 用法错误
const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync } = require('node:fs');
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

function main() {
  const wt = arg('worktree');
  const update = process.argv.includes('--update');
  if (!wt) {
    console.error('usage: node tools/structure_tools.js --worktree <worktree path> [--update]');
    process.exit(2);
  }
  const root = resolve(wt);
  if (!existsSync(root)) {
    console.error('worktree 不存在：' + root);
    process.exit(2);
  }
  const target = join(root, '.pipeline', 'tools');
  mkdirSync(target, { recursive: true });
  const out = { target, tools: [], errors: [] };
  for (const repo of REPOS) {
    const dir = join(target, repo.name);
    try {
      if (!existsSync(join(dir, '.git'))) {
        git(target, ['clone', '--quiet', repo.url, dir]);
      } else if (update) {
        git(dir, ['fetch', '--quiet', 'origin']);
        const branch = git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
        git(dir, ['reset', '--hard', 'origin/' + branch]);
      }
      out.tools.push({ name: repo.name, url: repo.url, dir, commit: git(dir, ['rev-parse', 'HEAD']) });
    } catch (e) {
      out.errors.push({ name: repo.name, error: e.message });
    }
  }
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.errors.length ? 1 : 0);
}

main();
