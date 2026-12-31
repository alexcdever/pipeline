#!/usr/bin/env node
// scope_check —— 范围核对的集合差（契约「流程」第 5 步）。只做确定性动作，不含判断。
// 用法: node tools/scope_check.js --worktree <path> --base <本地主分支名> --task <task.md 路径>
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
const worktree = arg('worktree');
const base = arg('base');
const taskPath = arg('task') || (worktree ? join(worktree, '.pipeline', 'task.md') : null);
if (!worktree || !base || !taskPath) {
  console.error('usage: node tools/scope_check.js --worktree <path> --base <branch> --task <task.md>');
  process.exit(2);
}

function git(dir, args) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ' -> ' + (r.stderr || r.stdout));
  return r.stdout;
}
function nameOnly(dir, range) {
  const out = git(dir, ['log', '--name-only', '--format=', range]);
  return new Set(out.split(/\r?\n/).map(s => s.trim()).filter(Boolean));
}
function diffNames(dir, range) {
  const out = git(dir, ['diff', '--name-only', range]);
  return new Set(out.split(/\r?\n/).map(s => s.trim()).filter(Boolean));
}

const text = readFileSync(taskPath, 'utf8');
function block(name) {
  const m = new RegExp('\`\`\`' + name + '\\s*\\n([\\s\\S]*?)\`\`\`').exec(text);
  return m ? m[1].split(/\r?\n/).map(s => s.trim()).filter(Boolean) : [];
}
const scope = block('scope');
const deprecated = block('deprecated-commits').flatMap(s => s.split(/\s+/)).filter(Boolean);

const branch = git(worktree, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
const mergeBaseDiff = diffNames(worktree, base + '...' + branch);
const commitFiles = nameOnly(worktree, base + '..' + branch);
const changed = new Set([...mergeBaseDiff, ...commitFiles]);

// 只豁免作废提交自身碰过的文件（不是它之后的所有提交）：先取该提交的 diff-tree 文件名。
const deprecatedFiles = new Set();
for (const sha of deprecated) {
  const out = git(worktree, ['show', '--pretty=format:', '--name-only', sha]);
  for (const f of out.split(/\r?\n/).map(s => s.trim()).filter(Boolean)) {
    // 该文件在作废提交之后又被改过（或已删）的不再豁免：豁免只覆盖作废提交留下的那一版内容。
    let same = false;
    try { same = git(worktree, ['diff', '--quiet', sha, 'HEAD', '--', f]) === '' && spawnSync('git', ['-C', worktree, 'cat-file', '-e', 'HEAD:' + f]).status === 0; } catch { same = false; }
    if (same) deprecatedFiles.add(f);
  }
}
function inScope(f) {
  return scope.some(s => f === s || f.startsWith(s.endsWith('/') ? s : s + '/'));
}
const outOfScope = [...changed].filter(f => !inScope(f) && !deprecatedFiles.has(f));
const onlyDeprecated = [...changed].filter(f => !inScope(f) && deprecatedFiles.has(f));

console.log(JSON.stringify({
  branch, base,
  changed: [...changed].sort(),
  scope,
  deprecatedCommits: deprecated,
  outOfScope: outOfScope.sort(),
  onlyDeprecated: onlyDeprecated.sort(),
  verdict: outOfScope.length ? 'out-of-scope' : (onlyDeprecated.length ? 'clean-with-deprecated' : 'clean')
}, null, 2));
