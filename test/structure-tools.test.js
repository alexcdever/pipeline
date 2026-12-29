const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const script = path.join(__dirname, '..', 'tools', 'structure_tools.js');

test('structure_tools 无参数报用法错误（退出码 2）', () => {
  const r = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage/);
});

test('structure_tools 的 worktree 不存在时报用法错误（退出码 2）', () => {
  const r = spawnSync(process.execPath, [script, '--worktree', path.join(__dirname, 'no-such-dir-xyz')], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /不存在/);
});

test('structure_tools 的 --source 目录不存在时报用法错误（退出码 2）', () => {
  const r = spawnSync(process.execPath, [script, '--worktree', __dirname, '--source', path.join(__dirname, 'no-such-src-xyz')], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--source/);
});
