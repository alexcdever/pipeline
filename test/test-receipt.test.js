const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = path.join(__dirname, '..', 'tools', 'test_receipt.js');

function sh(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, cmd + ' ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
}
function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-receipt-'));
  sh('git', ['init', '-q'], dir);
  sh('git', ['config', 'user.email', 't@example.com'], dir);
  sh('git', ['config', 'user.name', 't'], dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  sh('git', ['add', 'a.txt'], dir);
  sh('git', ['commit', '-q', '-m', 'init'], dir);
  return dir;
}
function run(args, cwd) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
}

test('test_receipt：write 后 verify 通过；脏工作区、新提交、命令不符都判不通过', () => {
  const dir = makeRepo();
  try {
    let r = run(['verify', '--repo', dir], dir);
    assert.equal(r.status, 1, '没有回执应不通过');
    r = run(['write', '--repo', dir, '--command', 'npm test'], dir);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(path.join(dir, '.git', 'pipeline', 'test-receipt.json')));
    r = run(['verify', '--repo', dir, '--command', 'npm test'], dir);
    assert.equal(r.status, 0, r.stdout);
    // 命令不符
    r = run(['verify', '--repo', dir, '--command', 'other'], dir);
    assert.equal(r.status, 1);
    // 脏工作区：write 拒绝、verify 不通过
    fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n');
    r = run(['write', '--repo', dir, '--command', 'npm test'], dir);
    assert.equal(r.status, 1);
    r = run(['verify', '--repo', dir, '--command', 'npm test'], dir);
    assert.equal(r.status, 1);
    // 新提交后 verify 不通过（commit/tree 变了）
    sh('git', ['add', 'a.txt'], dir);
    sh('git', ['commit', '-q', '-m', 'second'], dir);
    r = run(['verify', '--repo', dir, '--command', 'npm test'], dir);
    assert.equal(r.status, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('test_receipt：缺参数报用法错误（退出码 2）', () => {
  const r = run([], process.cwd());
  assert.equal(r.status, 2);
});
