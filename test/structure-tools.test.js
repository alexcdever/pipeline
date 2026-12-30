const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = path.join(__dirname, '..', 'tools', 'structure_tools.js');
const NAMES = ['crapper', 'dryer', 'mutator'];

function sh(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, cmd + ' ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
}
function makeGitRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  sh('git', ['init', '-q'], dir);
  sh('git', ['config', 'user.email', 't@example.com'], dir);
  sh('git', ['config', 'user.name', 't'], dir);
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  sh('git', ['add', 'README.md'], dir);
  sh('git', ['commit', '-q', '-m', 'init'], dir);
}
function run(args, env) {
  return spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

test('structure_tools 无参数报用法错误（退出码 2）', () => {
  const r = run([]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage/);
});

test('structure_tools 的 worktree 不存在时报用法错误（退出码 2）', () => {
  const r = run(['--worktree', path.join(__dirname, 'no-such-dir-xyz')]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /不存在/);
});

test('structure_tools 的 --source 目录不存在时报用法错误（退出码 2）', () => {
  const r = run(['--worktree', __dirname, '--source', path.join(__dirname, 'no-such-src-xyz')]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--source/);
});

test('structure_tools --offline 从共享缓存复制，不联网', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'st-cache-'));
  try {
    const cache = path.join(base, 'cache');
    for (const n of NAMES) makeGitRepo(path.join(cache, n));
    const wt = path.join(base, 'wt');
    fs.mkdirSync(wt);
    const r = run(['--worktree', wt, '--offline'], { PIPELINE_STRUCTURE_CACHE: cache });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const out = JSON.parse(r.stdout);
    assert.equal(out.cache, cache);
    assert.equal(out.tools.length, 3);
    for (const t of out.tools) {
      assert.ok(t.reusedFrom && t.reusedFrom.startsWith(cache), t.name + ' should come from cache');
      assert.ok(fs.existsSync(path.join(t.dir, 'README.md')));
    }
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('structure_tools --offline 且缓存不存在时有仓库失败（退出码 1）', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'st-cache-empty-'));
  try {
    const wt = path.join(base, 'wt');
    fs.mkdirSync(wt);
    const r = run(['--worktree', wt, '--offline'], { PIPELINE_STRUCTURE_CACHE: path.join(base, 'no-cache') });
    assert.equal(r.status, 1);
    const out = JSON.parse(r.stdout);
    assert.equal(out.errors.length, 3);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('structure_tools --seed-cache 把已装好的三个仓库存进共享缓存', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'st-seed-'));
  try {
    const wt = path.join(base, 'wt');
    for (const n of NAMES) makeGitRepo(path.join(wt, '.pipeline', 'tools', n));
    const cache = path.join(base, 'cache');
    const r = run(['--worktree', wt, '--seed-cache'], { PIPELINE_STRUCTURE_CACHE: cache });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    for (const n of NAMES) assert.ok(fs.existsSync(path.join(cache, n, '.git')), n + ' should be seeded');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
