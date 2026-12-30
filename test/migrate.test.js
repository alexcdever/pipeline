// migrate.js：v1 用户目录 → v2 仓库 pipeline/ 的显式迁移；演练不写、apply 才复制、不覆盖已有、不删旧文件、幂等。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const script = path.join(__dirname, '..', 'tools', 'migrate.js');

function sh(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, cmd + ' ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
}
function makeRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  sh('git', ['init', '-q'], dir);
  sh('git', ['config', 'user.email', 't@example.com'], dir);
  sh('git', ['config', 'user.name', 't'], dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  sh('git', ['add', 'a.txt'], dir);
  sh('git', ['commit', '-q', '-m', 'init'], dir);
}
function bucketOf(repo) {
  const real = fs.realpathSync(repo);
  return crypto.createHash('sha256').update(real).digest('hex').slice(0, 16);
}
function run(args) {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch {}
  return { ...r, json };
}

test('migrate：演练不写；apply 复制 runs/reports/baseline；不覆盖已有；不删旧；幂等', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'migrate-'));
  try {
    const repo = path.join(dir, 'repo');
    makeRepo(repo);
    const legacy = path.join(dir, 'legacy');
    const bucket = bucketOf(repo);
    const src = path.join(legacy, 'projects', bucket);
    fs.mkdirSync(path.join(src, 'runs'), { recursive: true });
    fs.mkdirSync(path.join(src, 'reports'), { recursive: true });
    fs.writeFileSync(path.join(src, 'runs', '20260101-000000-a.json'), '{"schema":1}\n');
    fs.writeFileSync(path.join(src, 'reports', '20260101.md'), '# 报告\n');
    fs.writeFileSync(path.join(src, 'baseline.json'), '{"schema":1,"metrics":{}}\n');
    fs.writeFileSync(path.join(src, 'test-receipt.json'), '{"old":1}\n'); // 回执不迁移

    let r = run(['--repo-root', repo, '--from', legacy]);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(r.json.apply, false);
    assert.equal(r.json.planned, 3);
    const dest = path.join(fs.realpathSync(path.join(repo, '.git')), 'pipeline');
    assert.equal(fs.existsSync(path.join(dest, 'runs')), false, '演练不应写盘');

    r = run(['--repo-root', repo, '--from', legacy, '--apply']);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(r.json.copied.length, 3);
    assert.ok(fs.existsSync(path.join(dest, 'runs', '20260101-000000-a.json')));
    assert.ok(fs.existsSync(path.join(dest, 'reports', '20260101.md')));
    assert.ok(fs.existsSync(path.join(dest, 'baseline.json')));
    assert.equal(fs.existsSync(path.join(dest, 'test-receipt.json')), false, '回执不迁移');
    assert.ok(fs.existsSync(path.join(src, 'runs', '20260101-000000-a.json')), '旧文件不删');

    // 已有目标文件不覆盖
    fs.writeFileSync(path.join(dest, 'baseline.json'), '{"new":1}\n');
    r = run(['--repo-root', repo, '--from', legacy, '--apply']);
    assert.equal(r.status, 0);
    assert.equal(r.json.copied.length, 0);
    assert.ok(r.json.skipped.length >= 1);
    assert.equal(fs.readFileSync(path.join(dest, 'baseline.json'), 'utf8'), '{"new":1}\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('migrate：找不到旧桶退出 1；缺参数或未知参数退出 2', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'migrate-missing-'));
  try {
    const repo = path.join(dir, 'repo');
    makeRepo(repo);
    assert.equal(run(['--repo-root', repo, '--from', path.join(dir, 'none')]).status, 1);
    assert.equal(run([]).status, 2);
    assert.equal(run(['--repo-root', repo, '--bogus']).status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
