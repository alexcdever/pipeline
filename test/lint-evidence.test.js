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
      writeDoc(repo, 'reviewer.md', '# reviewer\n\n- 影响集：执行者 7 个 + 我扩 1 个，退出码 0\n');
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
      fs.writeFileSync(tf, fs.readFileSync(tf, 'utf8') + '\n- 静态检查命令：`node --check app.js`\n');
      writeDoc(repo, 'executor.md', '# executor\n\n- `node --test "test/*.test.js"` → 退出码 0\n- 静态检查 `node --check app.js` → 退出码 1\n');
      writeDoc(repo, 'reviewer.md', '# reviewer\n\n- `node --test "test/*.test.js"` → 退出码 0\n- 静态检查 → 退出码 0\n');
    });
    assert.strictEqual(result.status, 1);
    assert.strictEqual(check('executor-full-test').ok, false);
    assert.match(check('executor-full-test').detail, /静态检查退出码不是 0/);
    assert.strictEqual(check('reviewer-full-test').ok, true);
  });
});
