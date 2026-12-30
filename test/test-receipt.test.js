// test_receipt v2：回执只能由真实 run 产生；verify 严格核对；status 管周期（5 次合并 / 7 天）；失败暂停；无 write。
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
  sh('git', ['init', '-q', '-b', 'main'], dir);
  sh('git', ['config', 'user.email', 't@example.com'], dir);
  sh('git', ['config', 'user.name', 't'], dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  sh('git', ['add', 'a.txt'], dir);
  sh('git', ['commit', '-q', '-m', 'init'], dir);
  return dir;
}
function run(args, cwd) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch {}
  return { ...r, json };
}
function stateOf(repo) {
  return path.join(repo, '.git', 'pipeline');
}
function commit(dir, file, content, msg) {
  fs.writeFileSync(path.join(dir, file), content);
  sh('git', ['add', file], dir);
  sh('git', ['commit', '-q', '-m', msg], dir);
}
function shrug(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

test('test_receipt：没有回执 verify 不通过；缺参数或未知参数退出码 2；write 已不存在', () => {
  const repo = makeRepo();
  try {
    assert.equal(run(['verify', '--repo', repo], repo).status, 1);
    assert.equal(run([], process.cwd()).status, 2);
    assert.equal(run(['verify', '--repo', repo, '--bogus', 'x'], repo).status, 2);
    assert.equal(run(['bogus', '--repo', repo], repo).status, 2);
    assert.equal(run(['write', '--repo', repo, '--command', 'true'], repo).status, 2);
  } finally { shrug(repo); }
});

test('run 真跑命令并写回执；verify 核对命令、ref、主机、时间；改动或换命令都失败', () => {
  const repo = makeRepo();
  try {
    const cmd = process.execPath + ' -e "process.exit(0)"';
    let r = run(['run', '--repo', repo, '--command', cmd], repo);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(r.json.ok, true);
    const receiptFile = path.join(stateOf(repo), 'test-receipt.json');
    assert.ok(fs.existsSync(receiptFile));
    const rec = JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
    assert.equal(rec.schema, 2);
    assert.equal(rec.scope, 'full');
    assert.equal(rec.ref, 'refs/heads/main');
    assert.ok(Array.isArray(rec.runs) && rec.runs[0].exit === 0);
    r = run(['verify', '--repo', repo, '--command', cmd, '--ref', 'main'], repo);
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.json.ok, true);
    assert.equal(run(['verify', '--repo', repo, '--command', 'other'], repo).status, 1);
    assert.equal(run(['verify', '--repo', repo, '--ref', 'other'], repo).status, 1);
    // 改 receipt 的 host 或把时间改到未来 → 失败
    const forged = { ...rec, host: 'not-this-host' };
    fs.writeFileSync(receiptFile, JSON.stringify(forged));
    assert.equal(run(['verify', '--repo', repo, '--command', cmd], repo).status, 1);
    const future = { ...rec, startedAt: new Date().toISOString(), finishedAt: new Date(Date.now() + 3600e3).toISOString() };
    fs.writeFileSync(receiptFile, JSON.stringify(future));
    assert.equal(run(['verify', '--repo', repo, '--command', cmd], repo).status, 1);
    fs.writeFileSync(receiptFile, JSON.stringify(rec));
    // 脏工作区 / 新提交 → 失败
    fs.writeFileSync(path.join(repo, 'a.txt'), 'dirty\n');
    assert.equal(run(['verify', '--repo', repo, '--command', cmd], repo).status, 1);
    commit(repo, 'a.txt', 'two\n', 'second');
    assert.equal(run(['verify', '--repo', repo, '--command', cmd], repo).status, 1);
    // 选项错误
    assert.equal(run(['run', '--repo', repo], repo).status, 2);
  } finally { shrug(repo); }
});

test('run 失败/超时/状态漂移：不写回执、清掉旧绿、main 记失败；status 暂停', () => {
  const repo = makeRepo();
  try {
    const ok = process.execPath + ' -e "process.exit(0)"';
    const bad = process.execPath + ' -e "process.exit(3)"';
    assert.equal(run(['run', '--repo', repo, '--command', ok], repo).status, 0);
    const receiptFile = path.join(stateOf(repo), 'test-receipt.json');
    assert.ok(fs.existsSync(receiptFile));
    // 失败命令
    let r = run(['run', '--repo', repo, '--command', bad], repo);
    assert.equal(r.status, 1);
    assert.equal(fs.existsSync(receiptFile), false, '失败后旧回执必须已作废');
    assert.equal(run(['verify', '--repo', repo, '--command', ok], repo).status, 1);
    const mainState = JSON.parse(fs.readFileSync(path.join(stateOf(repo), 'main-full.json'), 'utf8'));
    assert.ok(mainState.lastFailure && mainState.lastFailure.commit);
    // status 应暂停（due 且 paused）
    r = run(['status', '--repo', repo], repo);
    assert.equal(r.status, 0);
    assert.equal(r.json.paused, true);
    // 静态检查失败也算失败
    assert.equal(run(['run', '--repo', repo, '--command', ok, '--static', bad], repo).status, 1);
    // 命令写脏工作区 → 状态漂移，失败
    const dirty = process.execPath + ' -e "require(\'fs\').writeFileSync(\'drift.txt\',\'x\')"';
    assert.equal(run(['run', '--repo', repo, '--command', dirty], repo).status, 1);
    assert.equal(fs.existsSync(receiptFile), false);
    // 超时
    const slow = process.execPath + ' -e "setTimeout(()=>{},5000)"';
    assert.equal(run(['run', '--repo', repo, '--command', slow, '--timeout-seconds', '1'], repo).status, 1);
  } finally { shrug(repo); }
});

test('status：首次到期；成功后未到期；5 次合并或 7 天后到期；invalidate 删除回执', () => {
  const repo = makeRepo();
  try {
    let r = run(['status', '--repo', repo], repo);
    assert.equal(r.status, 0, '首次应到期：' + r.stdout);
    assert.equal(r.json.due, true);
    const ok = process.execPath + ' -e "process.exit(0)"';
    assert.equal(run(['run', '--repo', repo, '--command', ok], repo).status, 0);
    r = run(['status', '--repo', repo], repo);
    assert.equal(r.status, 1, r.stdout);
    assert.equal(r.json.due, false);
    // 4 次合并（--no-ff）未到 5，不是到期
    for (let i = 0; i < 4; i++) {
      sh('git', ['checkout', '-q', '-b', 'b' + i], repo);
      commit(repo, 'f' + i + '.txt', 'x\n', 'c' + i);
      sh('git', ['checkout', '-q', 'main'], repo);
      sh('git', ['merge', '-q', '--no-ff', '-m', 'm' + i, 'b' + i], repo);
    }
    r = run(['status', '--repo', repo], repo);
    assert.equal(r.status, 1, r.stdout);
    assert.equal(r.json.mergesSinceLastFull, 4);
    sh('git', ['checkout', '-q', '-b', 'b9'], repo);
    commit(repo, 'f9.txt', 'x\n', 'c9');
    sh('git', ['checkout', '-q', 'main'], repo);
    sh('git', ['merge', '-q', '--no-ff', '-m', 'm9', 'b9'], repo);
    r = run(['status', '--repo', repo], repo);
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.json.due, true);
    // 时间到期：改 finishedAt 为 8 天前
    const mf = path.join(stateOf(repo), 'main-full.json');
    const st = JSON.parse(fs.readFileSync(mf, 'utf8'));
    st.lastFull.finishedAt = new Date(Date.now() - 8 * 86400e3).toISOString();
    fs.writeFileSync(mf, JSON.stringify(st));
    r = run(['status', '--repo', repo], repo);
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.json.due, true);
    assert.ok(r.json.reasons.some((x) => x.includes('天')));
    // invalidate
    assert.equal(run(['invalidate', '--repo', repo], repo).status, 0);
    assert.equal(run(['verify', '--repo', repo, '--command', ok], repo).status, 1);
  } finally { shrug(repo); }
});

test('run 后成功会清掉失败暂停状态；回执带依赖指纹，锁文件改了要重验', () => {
  const repo = makeRepo();
  try {
    commit(repo, 'Cargo.lock', 'v1\n', 'lock');
    const ok = process.execPath + ' -e "process.exit(0)"';
    const bad = process.execPath + ' -e "process.exit(1)"';
    assert.equal(run(['run', '--repo', repo, '--command', bad], repo).status, 1);
    assert.equal(run(['status', '--repo', repo], repo).json.paused, true);
    assert.equal(run(['run', '--repo', repo, '--command', ok], repo).status, 0);
    const r = run(['status', '--repo', repo], repo);
    assert.equal(r.status, 1, r.stdout);
    assert.equal(r.json.paused, false);
    assert.equal(run(['verify', '--repo', repo, '--command', ok], repo).status, 0);
    // 伪造指纹 → 失败
    const rf = path.join(stateOf(repo), 'test-receipt.json');
    const rec = JSON.parse(fs.readFileSync(rf, 'utf8'));
    assert.ok(rec.lockfiles.includes('Cargo.lock'));
    fs.writeFileSync(rf, JSON.stringify({ ...rec, fingerprint: 'deadbeef' }));
    assert.equal(run(['verify', '--repo', repo, '--command', ok], repo).status, 1);
  } finally { shrug(repo); }
});
