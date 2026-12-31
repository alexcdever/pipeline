// test_receipt v2.0.1：回执必须绑定测试章程的全量+静态命令、当前分支与 HEAD；失败不签发且打印结果；verify 严格核字段。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = path.join(__dirname, '..', 'tools', 'test_receipt.js');
const OK = process.execPath + ' -e "process.exit(0)"';
const BAD = process.execPath + ' -e "process.exit(3)"';
const SLOW = process.execPath + ' -e "setTimeout(()=>{},5000)"';
const DIRTY = process.execPath + ' -e "require(\'fs\').writeFileSync(\'drift.txt\',\'x\')"';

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
function setCharter(repo, full, stat) {
  fs.writeFileSync(path.join(repo, 'AGENTS.md'),
    '# 项目\n\n## 测试\n- 全量集合：`' + full + '`（从仓库根跑）\n- 静态检查：' + (stat ? '`' + stat + '`' : '无静态检查') + '\n');
  sh('git', ['add', 'AGENTS.md'], repo);
  sh('git', ['commit', '-q', '-m', 'charter'], repo);
}
function makeRepoWith(full, stat) { const repo = makeRepo(); setCharter(repo, full, stat); return repo; }
function run(args, cwd) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch {}
  return { ...r, json };
}
function stateOf(repo) { return path.join(repo, '.git', 'pipeline'); }
function commit(dir, file, content, msg) {
  fs.writeFileSync(path.join(dir, file), content);
  sh('git', ['add', file], dir);
  sh('git', ['commit', '-q', '-m', msg], dir);
}
function shrug(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }

test('test_receipt：缺参数、未知参数、write 已不存在、无章程、命令与章程不符都退出 2', () => {
  const repo = makeRepo();
  try {
    assert.equal(run(['verify', '--repo', repo], repo).status, 1);
    assert.equal(run([], process.cwd()).status, 2);
    assert.equal(run(['verify', '--repo', repo, '--bogus', 'x'], repo).status, 2);
    assert.equal(run(['bogus', '--repo', repo], repo).status, 2);
    assert.equal(run(['write', '--repo', repo, '--command', 'true'], repo).status, 2);
    assert.equal(run(['run', '--repo', repo], repo).status, 2);
    assert.equal(run(['run', '--repo', repo, '--command', OK], repo).status, 2, '没有章程不能签发');
    setCharter(repo, OK, null);
    assert.equal(run(['run', '--repo', repo, '--command', BAD], repo).status, 2, '命令不符章程');
    assert.equal(run(['run', '--repo', repo, '--command', OK, '--static', BAD], repo).status, 2, '章程无静态检查却传 --static');
  } finally { shrug(repo); }
});

test('run 绑定章程命令并写回执；verify 核对命令、ref、主机、时间、字段；改动或换命令都失败', () => {
  const repo = makeRepoWith(OK, null);
  try {
    let r = run(['run', '--repo', repo, '--command', OK], repo);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(r.json.ok, true);
    const receiptFile = path.join(stateOf(repo), 'test-receipt.json');
    const rec = JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
    assert.equal(rec.schema, 2);
    assert.equal(rec.scope, 'full');
    assert.equal(rec.ref, 'refs/heads/main');
    assert.equal(rec.commands.full, OK);
    assert.ok(Array.isArray(rec.runs) && rec.runs.length === 1 && rec.runs[0].exit === 0);
    r = run(['verify', '--repo', repo, '--command', OK, '--ref', 'main'], repo);
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.json.ok, true);
    assert.equal(run(['verify', '--repo', repo, '--command', 'other'], repo).status, 1);
    assert.equal(run(['verify', '--repo', repo, '--ref', 'other'], repo).status, 1);
    // 缺 commands 或 runs 的回执不通过
    fs.writeFileSync(receiptFile, JSON.stringify({ ...rec, commands: undefined }));
    assert.equal(run(['verify', '--repo', repo, '--command', OK], repo).status, 1);
    fs.writeFileSync(receiptFile, JSON.stringify({ ...rec, runs: [] }));
    assert.equal(run(['verify', '--repo', repo, '--command', OK], repo).status, 1);
    // 改 host / 改到未来 / 改指纹
    fs.writeFileSync(receiptFile, JSON.stringify({ ...rec, host: 'not-this-host' }));
    assert.equal(run(['verify', '--repo', repo, '--command', OK], repo).status, 1);
    const future = { ...rec, startedAt: new Date().toISOString(), finishedAt: new Date(Date.now() + 3600e3).toISOString() };
    fs.writeFileSync(receiptFile, JSON.stringify(future));
    assert.equal(run(['verify', '--repo', repo, '--command', OK], repo).status, 1);
    fs.writeFileSync(receiptFile, JSON.stringify({ ...rec, fingerprint: 'deadbeef' }));
    assert.equal(run(['verify', '--repo', repo, '--command', OK], repo).status, 1);
    fs.writeFileSync(receiptFile, JSON.stringify(rec));
    // 脏工作区 / 新提交 → 失败
    fs.writeFileSync(path.join(repo, 'a.txt'), 'dirty\n');
    assert.equal(run(['verify', '--repo', repo, '--command', OK], repo).status, 1);
    commit(repo, 'a.txt', 'two\n', 'second');
    assert.equal(run(['verify', '--repo', repo, '--command', OK], repo).status, 1);
  } finally { shrug(repo); }
});

test('run 在非目标分支不能签发 main 回执；失败/超时/漂移不写回执、打印结果、main 记失败', () => {
  const repo = makeRepoWith(OK, null);
  try {
    sh('git', ['checkout', '-q', '-b', 'feature'], repo);
    assert.equal(run(['run', '--repo', repo, '--command', OK, '--ref', 'main'], repo).status, 1, '当前分支不是 main 时拒绝');
  } finally { shrug(repo); }

  const badRepo = makeRepoWith(BAD, null);
  try {
    const r = run(['run', '--repo', badRepo, '--command', BAD], badRepo);
    assert.equal(r.status, 1);
    assert.ok(r.stdout.trim().startsWith('{'), '失败也要输出结果 JSON：' + r.stdout);
    assert.equal(r.json.ok, false);
    assert.equal(fs.existsSync(path.join(stateOf(badRepo), 'test-receipt.json')), false);
    const mainState = JSON.parse(fs.readFileSync(path.join(stateOf(badRepo), 'main-full.json'), 'utf8'));
    assert.ok(mainState.lastFailure && mainState.lastFailure.commit);
    const st = run(['status', '--repo', badRepo], badRepo);
    assert.equal(st.status, 0);
    assert.equal(st.json.paused, true);
  } finally { shrug(badRepo); }

  const statRepo = makeRepoWith(OK, BAD);
  try {
    const r = run(['run', '--repo', statRepo, '--command', OK, '--static', BAD], statRepo);
    assert.equal(r.status, 1);
    assert.equal(r.json.ok, false);
    assert.equal(fs.existsSync(path.join(stateOf(statRepo), 'test-receipt.json')), false);
    assert.equal(run(['run', '--repo', statRepo, '--command', OK], statRepo).status, 2, '静态命令必须与章程一致');
  } finally { shrug(statRepo); }

  const driftRepo = makeRepoWith(DIRTY, null);
  try {
    const r = run(['run', '--repo', driftRepo, '--command', DIRTY], driftRepo);
    assert.equal(r.status, 1);
    assert.equal(r.json.ok, false);
    assert.match(r.json.reason, /漂移|不干净/);
  } finally { shrug(driftRepo); }

  const slowRepo = makeRepoWith(SLOW, null);
  try {
    assert.equal(run(['run', '--repo', slowRepo, '--command', SLOW, '--timeout-seconds', '1'], slowRepo).status, 1);
  } finally { shrug(slowRepo); }

  // 开跑先作废旧回执：成功一次，再让同一条命令失败一次
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-receipt-flip-'));
  const flag = path.join(dir, 'fail.flag');
  const flip = process.execPath + ' -e "process.exit(require(\'fs\').existsSync(' + JSON.stringify(flag).replace(/"/g, "'") + ')?1:0)"';
  const flipRepo = makeRepoWith(flip, null);
  try {
    assert.equal(run(['run', '--repo', flipRepo, '--command', flip], flipRepo).status, 0);
    assert.ok(fs.existsSync(path.join(stateOf(flipRepo), 'test-receipt.json')));
    fs.writeFileSync(flag, 'x');
    const r = run(['run', '--repo', flipRepo, '--command', flip], flipRepo);
    assert.equal(r.status, 1);
    assert.equal(fs.existsSync(path.join(stateOf(flipRepo), 'test-receipt.json')), false, '失败后旧回执必须作废');
    assert.equal(run(['verify', '--repo', flipRepo, '--command', flip], flipRepo).status, 1);
  } finally { shrug(flipRepo); shrug(dir); }
});

test('status：首次到期；成功后未到期；5 次合并或 7 天后到期；invalidate', () => {
  const repo = makeRepoWith(OK, null);
  try {
    let r = run(['status', '--repo', repo], repo);
    assert.equal(r.status, 0, '首次应到期：' + r.stdout);
    assert.equal(r.json.due, true);
    assert.equal(run(['run', '--repo', repo, '--command', OK], repo).status, 0);
    r = run(['status', '--repo', repo], repo);
    assert.equal(r.status, 1, r.stdout);
    assert.equal(r.json.due, false);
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
    const mf = path.join(stateOf(repo), 'main-full.json');
    const st = JSON.parse(fs.readFileSync(mf, 'utf8'));
    st.lastFull.finishedAt = new Date(Date.now() - 8 * 86400e3).toISOString();
    fs.writeFileSync(mf, JSON.stringify(st));
    r = run(['status', '--repo', repo], repo);
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.json.due, true);
    assert.ok(r.json.reasons.some((x) => x.includes('天')));
    assert.equal(run(['invalidate', '--repo', repo], repo).status, 0);
    assert.equal(run(['verify', '--repo', repo, '--command', OK], repo).status, 1);
  } finally { shrug(repo); }
});

test('回执带依赖指纹；失败暂停被一次成功 run 清除', () => {
  const repo = makeRepoWith(OK, null);
  try {
    commit(repo, 'Cargo.lock', 'v1\n', 'lock');
    assert.equal(run(['run', '--repo', repo, '--command', OK], repo).status, 0);
    const rf = path.join(stateOf(repo), 'test-receipt.json');
    const rec = JSON.parse(fs.readFileSync(rf, 'utf8'));
    assert.ok(rec.lockfiles.includes('Cargo.lock'));
    assert.equal(run(['verify', '--repo', repo, '--command', OK], repo).status, 0);
    fs.writeFileSync(rf, JSON.stringify({ ...rec, fingerprint: 'deadbeef' }));
    assert.equal(run(['verify', '--repo', repo, '--command', OK], repo).status, 1);
    const mf = path.join(stateOf(repo), 'main-full.json');
    const st = JSON.parse(fs.readFileSync(mf, 'utf8'));
    st.lastFailure = { commit: st.lastFull.commit, finishedAt: new Date().toISOString(), reason: 'x' };
    fs.writeFileSync(mf, JSON.stringify(st));
    assert.equal(run(['status', '--repo', repo], repo).json.paused, true);
    assert.equal(run(['run', '--repo', repo, '--command', OK], repo).status, 0);
    const st2 = run(['status', '--repo', repo], repo);
    assert.equal(st2.status, 1, st2.stdout);
    assert.equal(st2.json.paused, false);
  } finally { shrug(repo); }
});


test('verify：runs 必须覆盖每条静态命令；缺省 ref 要求当前分支与回执一致', () => {
  const STAT = process.execPath + ' -e "process.exit(0)"';
  const repo = makeRepoWith(OK, STAT);
  try {
    assert.equal(run(['run', '--repo', repo, '--command', OK, '--static', STAT], repo).status, 0);
    const rf = path.join(stateOf(repo), 'test-receipt.json');
    const rec = JSON.parse(fs.readFileSync(rf, 'utf8'));
    assert.equal(rec.runs.length, 2);
    assert.equal(rec.runs[1].label, 'static-1');
    assert.equal(run(['verify', '--repo', repo], repo).status, 0, '缺 --ref 时默认核当前分支');
    // 删掉静态检查那条执行记录 → verify 失败
    fs.writeFileSync(rf, JSON.stringify({ ...rec, runs: [rec.runs[0]] }));
    assert.equal(run(['verify', '--repo', repo, '--command', OK], repo).status, 1);
    // 同提交切到别的分支：默认 verify 失败，显式 --ref main 才通过
    fs.writeFileSync(rf, JSON.stringify(rec));
    sh('git', ['checkout', '-q', '-b', 'other'], repo);
    assert.equal(run(['verify', '--repo', repo], repo).status, 1);
    assert.equal(run(['verify', '--repo', repo, '--ref', 'main'], repo).status, 0);
  } finally { shrug(repo); }
});
test('章程的多条静态检查逐条执行、核对顺序，缺一项不签发', () => {
  const second = process.execPath + ' --version';
  const repo = makeRepoWith(OK, OK + '`、`' + second);
  try {
    const args = ['run', '--repo', repo, '--command', OK, '--static', OK];
    assert.equal(run(args, repo).status, 2);
    const result = run([...args, '--static', second], repo);
    assert.equal(result.status, 0, result.stderr);
    const rf = path.join(stateOf(repo), 'test-receipt.json');
    const receipt = JSON.parse(fs.readFileSync(rf, 'utf8'));
    assert.deepEqual(receipt.runs.map((x) => x.command), [OK, OK, second]);
    assert.equal(run(['verify', '--repo', repo], repo).status, 0);
    receipt.runs.pop();
    fs.writeFileSync(rf, JSON.stringify(receipt));
    assert.equal(run(['verify', '--repo', repo], repo).status, 1);
  } finally { shrug(repo); }
});
test('全量集合保留全部子命令，章程中标注的运行目录不当作命令', () => {
  const other = process.execPath + ' --version';
  const repo = makeRepoWith(OK, null);
  try {
    fs.writeFileSync(path.join(repo, 'AGENTS.md'), '## 测试\n- 全量集合：`' + OK + '`、`' + other + '`（从 `.` 跑）\n- 静态检查：无静态检查\n');
    sh('git', ['commit', '-qam', 'multi'], repo);
    const args = ['run', '--repo', repo, '--command'];
    assert.equal(run([...args, OK], repo).status, 2);
    assert.equal(run([...args, OK + ' && ' + other], repo).status, 0);
  } finally { shrug(repo); }
});

test('回执：相同命令在根目录通过、子目录失败，目录声明不能被丢弃', () => {
  const cmd = 'node check.js';
  const repo = makeRepo();
  try {
    fs.mkdirSync(path.join(repo, 'frontend'));
    fs.writeFileSync(path.join(repo, 'check.js'), 'process.exit(0)');
    fs.writeFileSync(path.join(repo, 'frontend/check.js'), 'process.exit(1)');
    fs.writeFileSync(path.join(repo, 'AGENTS.md'), '## 测试\n- 全量集合：`node check.js`（从 `frontend` 跑）\n- 静态检查：无静态检查\n');
    sh('git', ['add', '.'], repo);
    sh('git', ['commit', '-qm', 'different results'], repo);
    assert.equal(spawnSync(process.execPath, ['check.js'], {cwd: repo}).status, 0);
    assert.equal(spawnSync(process.execPath, ['check.js'], {cwd: path.join(repo, 'frontend')}).status, 1);
    assert.equal(run(['run', '--repo', repo, '--command', cmd], repo).status, 1);
    assert.equal(fs.existsSync(path.join(stateOf(repo), 'test-receipt.json')), false);
    fs.writeFileSync(path.join(repo, 'check.js'), 'process.exit(1)');
    fs.writeFileSync(path.join(repo, 'frontend/check.js'), 'process.exit(0)');
    sh('git', ['commit', '-qam', 'swap result'], repo);
    assert.equal(run(['run', '--repo', repo, '--command', cmd], repo).status, 0);
    const rf = path.join(stateOf(repo), 'test-receipt.json');
    const rec = JSON.parse(fs.readFileSync(rf, 'utf8'));
    assert.equal(rec.commands.cwd, 'frontend');
    assert.equal(run(['verify', '--repo', repo], repo).status, 0);
    fs.writeFileSync(rf, JSON.stringify({...rec, commands: {...rec.commands, cwd: '.'}}));
    assert.equal(run(['verify', '--repo', repo], repo).status, 1);
  } finally { shrug(repo); }
});

test('回执：静态检查漏填与明确写无静态检查不同', () => {
  const repo = makeRepo();
  try {
    fs.writeFileSync(path.join(repo, 'AGENTS.md'), '## 测试\n- 全量集合：`' + OK + '`\n');
    sh('git', ['add', 'AGENTS.md'], repo);
    sh('git', ['commit', '-qm', 'incomplete'], repo);
    assert.equal(run(['run', '--repo', repo, '--command', OK], repo).status, 2);
    fs.writeFileSync(path.join(repo, 'AGENTS.md'), '## 测试\n- 全量集合：`' + OK + '`\n- 静态检查：无静态检查\n- 静态检查：`' + OK + '`\n');
    sh('git', ['commit', '-qam', 'mixed'], repo);
    assert.equal(run(['run', '--repo', repo, '--command', OK], repo).status, 2);
  } finally { shrug(repo); }
});

test('回执：拒绝重复、乱序、超时和信号中止的记录', () => {
  const repo = makeRepoWith(OK, OK);
  try {
    assert.equal(run(['run','--repo',repo,'--command',OK,'--static',OK], repo).status, 0);
    const file = path.join(stateOf(repo), 'test-receipt.json');
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    const [a,b] = rec.runs;
    for (const runs of [[a,b,b], [b,a], [a,{...b,timedOut:true}], [{...a,signal:'SIGTERM'},b]]) {
      fs.writeFileSync(file, JSON.stringify({...rec,runs}));
      assert.equal(run(['verify','--repo',repo], repo).status, 1);
    }
  } finally { shrug(repo); }
});