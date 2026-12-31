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
// 真实隔离解释器和最小 Python 包，测试不下载上游依赖。
function makeTool(dir, name, broken = false) {
  makeGitRepo(dir);
  const win = process.platform === 'win32';
  sh(win ? 'python' : 'python3', ['-m', 'venv', '--without-pip', '.venv'], dir);
  const py = path.join(dir, '.venv', win ? 'Scripts/python.exe' : 'bin/python');
  const site = sh(py, ['-I', '-c', 'import sysconfig; print(sysconfig.get_path("purelib"))'], dir);
  const src = path.join(dir, 'src');
  fs.mkdirSync(src);
  fs.writeFileSync(path.join(site, 'source.pth'), src + '\n');
  fs.writeFileSync(path.join(src, name + '.py'), 'import sys\nif sys.argv[0] != \'-c\': assert sys.argv[1:] == [\"--help\"]\n');
  fs.writeFileSync(path.join(site, 'tree_sitter_language_pack.py'),
    'def get_parser(*args, **kw): return None\n' + (broken ? '' : 'def download(*args, **kw): pass\n'));
  if (name !== 'mutator') {
    const helper = path.join(src, name, name === 'crapper' ? 'languages' : '');
    fs.mkdirSync(helper, {recursive: true});
    fs.writeFileSync(path.join(helper, 'treesitter.py'), 'from tree_sitter_language_pack import download, get_parser\n');
  }
  sh(py, ['-I', '-m', name, '--help'], dir);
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
    for (const n of NAMES) makeTool(path.join(cache, n), n);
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
    for (const n of NAMES) makeTool(path.join(wt, '.pipeline', 'tools', n), n);
    const cache = path.join(base, 'cache');
    const r = run(['--worktree', wt, '--seed-cache'], { PIPELINE_STRUCTURE_CACHE: cache });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    for (const n of NAMES) assert.ok(fs.existsSync(path.join(cache, n, '.git')), n + ' should be seeded');
    fs.rmSync(wt, {recursive: true, force: true});
    const next = path.join(base, 'next');
    fs.mkdirSync(next);
    const reused = run(['--worktree', next, '--offline'], { PIPELINE_STRUCTURE_CACHE: cache });
    assert.equal(reused.status, 0, reused.stdout);
    for (const t of JSON.parse(reused.stdout).tools) assert.ok(t.reusedFrom === path.join(cache, t.name) && t.prepared);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('structure_tools：只检查帮助不足以发现延迟导入失败，离线不安装且不能覆盖旧缓存', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'st-api-'));
  try {
    const wt = path.join(base, 'wt');
    const cache = path.join(base, 'cache');
    fs.mkdirSync(cache);
    for (const n of NAMES) {
      const repo = path.join(wt, '.pipeline', 'tools', n);
      makeTool(repo, n, true);
    }
    const r = run(['--worktree', wt, '--offline', '--seed-cache'], {PIPELINE_STRUCTURE_CACHE: cache});
    assert.equal(r.status, 1, r.stdout);
    assert.equal(JSON.parse(r.stdout).errors.length, 3);
    for (const e of JSON.parse(r.stdout).errors) assert.match(e.error, /download/);
    assert.deepEqual(fs.readdirSync(cache), []);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
test('structure_tools：只有依赖旧接口的上游版本才约束，mutator 跟随同级 crapper', () => {
  const { needsDownload } = require(script);
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'st-version-'));
  try {
    const helper = path.join(base, 'crapper/src/crapper/languages/treesitter.py');
    fs.mkdirSync(path.dirname(helper), {recursive: true});
    for (const imports of ['download, get_parser', 'get_parser']) {
      fs.writeFileSync(helper, 'from tree_sitter_language_pack import ' + imports);
      for (const n of ['crapper', 'mutator']) assert.equal(needsDownload(path.join(base, n), n), imports.includes('download'));
      fs.writeFileSync(helper, 'from tree_sitter_language_pack import (\\n    get_parser,\\n    download,\\n)\\n');
      assert.equal(needsDownload(path.join(base, 'crapper'), 'crapper'), true);
      fs.writeFileSync(helper, 'from tree_sitter_language_pack import (\\n    get_parser,\\n)\\n');
      assert.equal(needsDownload(path.join(base, 'crapper'), 'crapper'), false);
    }
  } finally { fs.rmSync(base, {recursive: true, force: true}); }
});

test('structure_tools：语法包缓存随共享缓存走，venv 启动钩子指向它', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'st-lp-'));
  try {
    const wt = path.join(base, 'wt');
    const toolsDir = path.join(wt, '.pipeline', 'tools');
    for (const n of NAMES) makeTool(path.join(toolsDir, n), n);
    fs.mkdirSync(path.join(toolsDir, 'language-pack', 'v1'), { recursive: true });
    fs.writeFileSync(path.join(toolsDir, 'language-pack', 'v1', 'x'), '1');
    const cache = path.join(base, 'cache');
    const r = run(['--worktree', wt, '--seed-cache'], { PIPELINE_STRUCTURE_CACHE: cache });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(fs.existsSync(path.join(cache, 'language-pack', 'v1', 'x')), '语法包缓存应随 seed 进共享缓存');
    const next = path.join(base, 'next');
    fs.mkdirSync(next);
    const reused = run(['--worktree', next, '--offline'], { PIPELINE_STRUCTURE_CACHE: cache });
    assert.equal(reused.status, 0, reused.stdout + reused.stderr);
    const lp = path.join(next, '.pipeline', 'tools', 'language-pack');
    assert.ok(fs.existsSync(path.join(lp, 'v1', 'x')), '离线复制应带上语法包缓存');
    const py = path.join(next, '.pipeline', 'tools', 'crapper', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    const envOut = sh(py, ['-I', '-c', 'import os; print(os.environ.get("TREE_SITTER_LANGUAGE_PACK_CACHE_DIR", ""))'], next);
    assert.equal(fs.realpathSync(envOut), fs.realpathSync(lp));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('rewriteVenv：源目录经符号链接（macOS /var）出现时也改写，不叠前缀', () => {
  const { rewriteVenv } = require(script);
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'st-rw-'));
  try {
    const real = path.join(base, 'real');
    const link = path.join(base, 'link');
    fs.mkdirSync(path.join(real, 'tool'), { recursive: true });
    fs.symlinkSync(real, link, 'dir');
    const from = path.join(link, 'tool');
    const dst = path.join(base, 'dst', 'tool');
    const sp = path.join(dst, '.venv', 'lib', 'python3.11', 'site-packages');
    fs.mkdirSync(sp, { recursive: true });
    fs.mkdirSync(path.join(dst, '.venv', 'bin'), { recursive: true });
    const pth = path.join(sp, '__editable__.x.pth');
    fs.writeFileSync(pth, path.join(fs.realpathSync(from), 'src') + '\n');
    rewriteVenv(dst, from);
    assert.equal(fs.readFileSync(pth, 'utf8'), path.join(fs.realpathSync(dst), 'src') + '\n');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
