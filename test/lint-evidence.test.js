// lint 的验证证据检查：只认「验证命令/影响集之后出现的退出码 0」；非 0、未跑、或别的命令的 0 都不算。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runLint } = require('./helpers');
const { makeLintRepo, pipelineFile } = require('./lint-fixture');

function runWith(dir, prepare) {
  const { repo } = makeLintRepo(dir);
  if (prepare) prepare(repo);
  const dataRoot = path.join(dir, 'data');
  const result = runLint(['--repo-root', repo], { dataRoot });
  const [bucket] = fs.readdirSync(path.join(dataRoot, 'projects'));
  const runsDir = path.join(dataRoot, 'projects', bucket, 'runs');
  const name = fs.readdirSync(runsDir)[0];
  const record = JSON.parse(fs.readFileSync(path.join(runsDir, name), 'utf8'));
  const check = (id) => record.checks.find((c) => c.id === id);
  return { result, record, check };
}

function writeDoc(repo, name, text) {
  fs.writeFileSync(pipelineFile(repo, name), text);
}

test('lint：退出码 1 不算通过；别的命令的退出码 0 不能冒充验证命令的 0', () => {
  withTempDir((dir) => {
    const { result, check } = runWith(dir, (repo) => writeDoc(repo, 'executor.md',
      '# executor\n\n- `node --test "test/*.test.js"` → 退出码 1，测试失败\n'));
    assert.strictEqual(result.status, 1);
    assert.strictEqual(check('executor-full-test').ok, false);
    assert.match(check('executor-full-test').detail, /退出码不是 0/);
  });
  withTempDir((dir) => {
    const { check } = runWith(dir, (repo) => writeDoc(repo, 'reviewer.md',
      '# reviewer\n\n- git status 退出码 0，npm test 未跑\n'));
    assert.strictEqual(check('reviewer-full-test').ok, false);
  });
});

test('lint：影响集模式——task.md 写「验证方式：影响集」时，文档写影响集 + 退出码 0 可通过；写影响集未跑/退出码 1 不通过', () => {
  const addMode = (repo) => {
    const t = fs.readFileSync(pipelineFile(repo, 'task.md'), 'utf8') + '\n- 验证方式：影响集（大套件档）\n';
    fs.writeFileSync(pipelineFile(repo, 'task.md'), t);
  };
  withTempDir((dir) => {
    const { result, record, check } = runWith(dir, (repo) => {
      addMode(repo);
      writeDoc(repo, 'executor.md', '# executor\n\n- 影响集（7 个测试文件）：`npx tsx --test a_test.ts` → 退出码 0\n');
      writeDoc(repo, 'reviewer.md', '# reviewer\n\n- 影响集：`npx tsx --test a_test.ts b_test.ts` 退出码 0\n');
    });
    assert.strictEqual(result.status, 0, JSON.stringify(record.checks));
    assert.strictEqual(record.verification.mode, 'impact');
    assert.strictEqual(check('executor-full-test').ok, true);
    assert.strictEqual(check('reviewer-full-test').ok, true);
  });
  withTempDir((dir) => {
    const { check } = runWith(dir, (repo) => {
      addMode(repo);
      writeDoc(repo, 'executor.md', '# executor\n\n- 影响集未跑，退出码 1\n');
    });
    assert.strictEqual(check('executor-full-test').ok, false);
  });
});


test('lint：同一文档后一条验证退出码 1 覆盖前面的 0；声明了静态检查时静态非 0 不算通过', () => {
  withTempDir((dir) => {
    const { check } = runWith(dir, (repo) => writeDoc(repo, 'executor.md',
      '# executor\n\n- `node --test "test/*.test.js"` → 退出码 0\n- `node --test "test/*.test.js"` → 退出码 1\n'));
    assert.strictEqual(check('executor-full-test').ok, false);
    assert.match(check('executor-full-test').detail, /退出码不是 0/);
  });
  withTempDir((dir) => {
    const { result, check } = runWith(dir, (repo) => {
      const tf = pipelineFile(repo, 'task.md');
      fs.writeFileSync(tf, fs.readFileSync(tf, 'utf8').replace('- 静态检查命令：无静态检查', '- 静态检查命令：`node --check app.js`'));
      writeDoc(repo, 'executor.md', '# executor\n\n- `node --test "test/*.test.js"` → 退出码 0\n- 静态检查 `node --check app.js` → 退出码 1\n');
      writeDoc(repo, 'reviewer.md', '# reviewer\n\n- `node --test "test/*.test.js"` → 退出码 0\n- 静态检查 `node --check app.js` → 退出码 0\n');
    });
    assert.strictEqual(result.status, 1);
    assert.strictEqual(check('executor-full-test').ok, false);
    assert.match(check('executor-full-test').detail, /静态检查退出码不是 0/);
    assert.strictEqual(check('reviewer-full-test').ok, true);
  });
});
test('lint：后面的普通叙述只提到命令，不覆盖前面的实际执行记录', () => {
  withTempDir((dir) => {
    const { result, check } = runWith(dir, (repo) => {
      writeDoc(repo, 'executor.md', '# executor\n\n- `node --test "test/*.test.js"` 退出码 0，12 条全过\n\n后续建议：\n- `node --test "test/*.test.js"` 的耗时可继续优化。\n');
      writeDoc(repo, 'reviewer.md', '# reviewer\n\n- `node --test "test/*.test.js"` exit=0，12 条全过\n- 备注：`node --test "test/*.test.js"` 耗时约 1 秒。\n');
    });
    assert.strictEqual(result.status, 0, JSON.stringify(check('executor-full-test')) + JSON.stringify(check('reviewer-full-test')));
  });
});

test('lint：测试与静态检查各自配对，一次成功不能借给另一条，超时不算通过', () => {
  withTempDir((dir) => {
    const { check } = runWith(dir, (repo) => {
      const tf = pipelineFile(repo, 'task.md');
      fs.writeFileSync(tf, fs.readFileSync(tf, 'utf8').replace('- 静态检查命令：无静态检查', '- 静态检查命令：`node --check app.js`'));
      writeDoc(repo, 'executor.md', '# executor\n\n- `node --test "test/*.test.js"` 退出码 0\n- 静态检查，详见日志\n');
      writeDoc(repo, 'reviewer.md', '# reviewer\n\n- `node --test "test/*.test.js"` 退出码 0，静态检查退出码 0\n');
    });
    assert.strictEqual(check('executor-full-test').ok, false);
    assert.match(check('executor-full-test').detail, /静态检查没记退出码/);
  });
  withTempDir((dir) => {
    const { check } = runWith(dir, (repo) => writeDoc(repo, 'executor.md',
      '# executor\n\n- `node --test "test/*.test.js"` 退出码 0\n- `node --test "test/*.test.js"` 超时\n'));
    assert.strictEqual(check('executor-full-test').ok, false);
  });
});
const full = '`node --test "test/*.test.js"`';
function evidence(text, task = '') {
  return withTempDir((dir) => {
    const { check } = runWith(dir, (repo) => {
      const tf = pipelineFile(repo, 'task.md');
      let taskText = fs.readFileSync(tf, 'utf8');
      if (task.includes('静态检查命令')) taskText = taskText.replace('- 静态检查命令：无静态检查', task);
      else taskText += '\n' + task;
      fs.writeFileSync(tf, taskText);
      writeDoc(repo, 'executor.md', text);
    });
    return check('executor-full-test').ok;
  });
}

test('lint：同一段落与同一行都不能借别的命令的退出码，子集不等于全量', () => {
  for (const text of [full + '\n`git status` exit 0', full + '，`git status` exit 0',
    full.slice(0, -1) + ' -t smoke` exit 0', full + ' exit 0\n' + full + ' 失败',
    full + ' exit 0\n' + full + ' 未执行', full + ' 退出码 0.5']) {
    assert.equal(evidence(text), false, text);
  }
  assert.equal(evidence(full + ' exit 1\n' + full + ' 退出 0'), true);
});

test('lint：每条静态检查都需要自己的命令和结果，命令有共同前缀也区分', () => {
  const task = '- 静态检查命令：`lint`、`lint --types`\n- 静态检查命令：`fmt`';
  const first = full + ' exit 0\n- `lint` exit 0';
  assert.equal(evidence(first, task), false);
  const all = first + '\n- `lint --types` exit=0\n- `fmt` 退出 0';
  assert.equal(evidence(all, task), true);
  assert.equal(evidence(all + '\n- `fmt` timeout', task), false);
  assert.equal(evidence(first + '\n- 静态检查 exit 0', task), false);
});

test('lint：影响集逐命令判断，回落全量后不能借选跑记录', () => {
  const task = '- 验证方式：影响集';
  const selected = '- 影响集 `node a` exit 1\n- 影响集 `node b` exit 0';
  assert.equal(evidence(selected, task), false);
  assert.equal(evidence(selected + '\n- 影响集 `node a` exit 0', task), true);
  assert.equal(evidence('影响集 `node a` exit 0', task + '；未回落全量'), true);
  assert.equal(evidence('影响集 `node a` exit 0', '- 验证方式：影响集（大套件档）；已回落全量（改到公共接口）'), false);
});

test('lint：括号里的耗时不遮掉失败，超时阈值的叙述不算超时', () => {
  const ok = full + ' 退出码 0\n';
  assert.equal(evidence(ok + full + ' 退出码 1（耗时 3 秒）'), false);
  assert.equal(evidence(ok + full + ' 超时阈值为 30 秒'), true);
  assert.equal(evidence(ok + full + ' 超时（30 秒）'), false);
  assert.equal(evidence(ok + '`lint` exit 0\n`lint` exit 1(3s)', '- 静态检查命令：`lint`'), false);
});

test('lint：显式选跑漏记一条结果或遗漏静态声明时不能通过', () => {
  assert.equal(evidence('影响集 `a` exit 0\n影响集 `b`', '- 验证方式：影响集'), false);
  withTempDir((dir) => {
    const { result } = runWith(dir, (repo) => {
      const file = pipelineFile(repo, 'task.md');
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('- 静态检查命令：无静态检查', ''));
    });
    assert.equal(result.status, 1);
  });
});

test('lint：同命令跨类型记录取最后实际结果，混合静态声明拒绝，回落否定不乱判', () => {
  const block = (text, task='') => evidence(text, task);
  assert.equal(block(full + ' exit 0\n- 影响集 ' + full + ' exit 1'), false);
  assert.equal(block('- 影响集 `node a` exit 0\n- `node a` exit 1', '- 验证方式：影响集'), false);
  assert.equal(block(full + ' exit 0\n- 影响集 ' + full + ' exit 0', '- 验证方式：影响集'), true);
  for (const neg of ['不需要回落全量', '不打算回落全量', '无需回落全量', '回落全量：否', '未计划回落全量', '没有打算回落全量', '是否回落全量：否', '是否回落全量（否）']) {
    assert.equal(block('- 影响集 `node a` exit 0', '- 验证方式：影响集；' + neg), true, neg);
  }
  for (const yes of ['回落全量：是', '回落全量（是）', '是否回落全量：是', '是否回落全量（是）', '是否回落全量：有', '不需要回落全量；但实际回落全量：是']) {
    assert.equal(block('- 影响集 `node a` exit 0', '- 验证方式：影响集；' + yes), false, yes);
  }
  withTempDir((dir) => {
    const { result } = runWith(dir, (repo) => {
      const file = pipelineFile(repo, 'task.md');
      fs.appendFileSync(file, '\n- 静态检查命令：无静态检查\n- 静态检查命令：`lint`\n');
    });
    assert.equal(result.status, 1);
  });
});