// 验收标准 2：三类不合格各自让对应那一项 ok:false 且退出码 1。
// 另外守两条：某一项自己跑不起来也算不过；task.md 里没记命令时第 3、4 项都不过。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runLint } = require('./helpers');
const { makeLintRepo, commitFile, pipelineFile } = require('./lint-fixture');

// 跑一次 lint 把记录读回来：不合格的仓库每次都要落到 runs/ 里，才有得查。
function lintRepo(dir, prepare) {
  const { repo } = makeLintRepo(dir);
  if (prepare) prepare(repo);
  const dataRoot = path.join(dir, 'data');
  const result = runLint(['--repo-root', repo], { dataRoot });
  const [bucket] = fs.readdirSync(path.join(dataRoot, 'projects'));
  const runsDir = path.join(dataRoot, 'projects', bucket, 'runs');
  const names = fs.readdirSync(runsDir);
  const record = JSON.parse(fs.readFileSync(path.join(runsDir, names[0]), 'utf8'));
  return { repo, result, record, runsDir, names };
}

const checkById = (record, id) => record.checks.find((c) => c.id === id);

test('删掉 reviewer.md：reviewer-full-test 不过，退出码 1，verdict 是 checks-failed', () => {
  withTempDir((dir) => {
    const { result, record } = lintRepo(dir, (repo) => fs.rmSync(pipelineFile(repo, 'reviewer.md')));
    assert.strictEqual(result.status, 1, '退出码应当是 1，实际 ' + result.status);
    assert.strictEqual(record.verdict, 'checks-failed');
    assert.strictEqual(checkById(record, 'reviewer-full-test').ok, false);
    assert.match(checkById(record, 'reviewer-full-test').detail, /没有 \.pipeline\/reviewer\.md/);
    // 少一个文件同时踩两项：四文件那项也说它缺；没被殃及的只有 scope 与前两项命令检查。
    assert.deepStrictEqual(record.checks.filter((c) => !c.ok).map((c) => c.id),
      ['pipeline-files', 'reviewer-full-test']);
    assert.strictEqual(checkById(record, 'executor-full-test').ok, true);
  });
});

test('删掉 progress.md：pipeline-files 不过，detail 说清缺哪个', () => {
  withTempDir((dir) => {
    const { result, record } = lintRepo(dir, (repo) => fs.rmSync(pipelineFile(repo, 'progress.md')));
    assert.strictEqual(result.status, 1);
    assert.deepStrictEqual(record.checks.filter((c) => !c.ok).map((c) => c.id), ['pipeline-files']);
    assert.match(checkById(record, 'pipeline-files').detail, /缺 progress\.md/);
  });
});

test('空的 task.md 不算「齐」：pipeline-files 不过', () => {
  withTempDir((dir) => {
    const { result, record } = lintRepo(dir, (repo) => fs.writeFileSync(pipelineFile(repo, 'task.md'), '  \n\n'));
    assert.strictEqual(result.status, 1);
    assert.match(checkById(record, 'pipeline-files').detail, /内容为空 task\.md/);
  });
});

test('executor.md 里去掉全量测试那条：executor-full-test 不过，reviewer 不受影响', () => {
  withTempDir((dir) => {
    const { result, record } = lintRepo(dir, (repo) => {
      const text = fs.readFileSync(pipelineFile(repo, 'executor.md'), 'utf8')
        .split('\n').filter((line) => !line.includes('node --test')).join('\n');
      fs.writeFileSync(pipelineFile(repo, 'executor.md'), text);
    });
    assert.strictEqual(result.status, 1);
    assert.deepStrictEqual(record.checks.filter((c) => !c.ok).map((c) => c.id), ['executor-full-test']);
    assert.match(checkById(record, 'executor-full-test').detail, /没记全量测试命令/);
    assert.strictEqual(checkById(record, 'reviewer-full-test').ok, true);
  });
});

test('只有退出码、没命令的 executor.md：executor-full-test 也不过', () => {
  withTempDir((dir) => {
    const { record } = lintRepo(dir, (repo) => {
      fs.writeFileSync(pipelineFile(repo, 'executor.md'), '# executor\n\n- 全量测试跑过了，退出码 0\n');
    });
    assert.strictEqual(checkById(record, 'executor-full-test').ok, false);
  });
});

test('只有命令、没退出码的 reviewer.md：reviewer-full-test 不过', () => {
  withTempDir((dir) => {
    const { record } = lintRepo(dir, (repo) => {
      fs.writeFileSync(pipelineFile(repo, 'reviewer.md'), '# reviewer\n\n- 跑了 \`node --test "test/*.test.js"\`，全绿\n');
    });
    assert.strictEqual(checkById(record, 'reviewer-full-test').ok, false);
    assert.match(checkById(record, 'reviewer-full-test').detail, /没记退出码/);
  });
});

test('「exit code: 0」这种写法也算记了退出码', () => {
  withTempDir((dir) => {
    const { result, record } = lintRepo(dir, (repo) => {
      fs.writeFileSync(pipelineFile(repo, 'reviewer.md'),
        '# reviewer\n\n- \`node --test "test/*.test.js"\` → exit code: 0，12 条全过\n');
    });
    assert.strictEqual(result.status, 0, '四项都该过，实际 ' + JSON.stringify(record.checks));
    assert.strictEqual(checkById(record, 'reviewer-full-test').ok, true);
  });
});

test('加一个 scope 外的改动：scope 不过，detail 列出越界的文件', () => {
  withTempDir((dir) => {
    const { result, record } = lintRepo(dir, (repo) => {
      commitFile(repo, 'docs/notes.md', '# 范围外的文件\n', '越界改动');
    });
    assert.strictEqual(result.status, 1);
    assert.deepStrictEqual(record.checks.filter((c) => !c.ok).map((c) => c.id), ['scope']);
    assert.match(checkById(record, 'scope').detail, /docs\/notes\.md/);
  });
});

test('task.md 里没记全量测试命令：第 3、4 项都不过，detail 说明原因', () => {
  withTempDir((dir) => {
    const { result, record } = lintRepo(dir, (repo) => {
      const text = fs.readFileSync(pipelineFile(repo, 'task.md'), 'utf8')
        .split('\n').filter((line) => !line.includes('全量测试命令')).join('\n');
      fs.writeFileSync(pipelineFile(repo, 'task.md'), text);
    });
    assert.strictEqual(result.status, 1);
    const detail = /task\.md 里没记全量测试命令/;
    assert.match(checkById(record, 'executor-full-test').detail, detail);
    assert.match(checkById(record, 'reviewer-full-test').detail, detail);
  });
});

test('不是 git 仓库：scope 与 changedLines 都按「跑不起来」办，不放过', () => {
  withTempDir((dir) => {
    const repo = path.join(dir, 'plain');
    fs.mkdirSync(path.join(repo, '.pipeline'), { recursive: true });
    for (const name of ['task.md', 'progress.md', 'executor.md', 'reviewer.md']) {
      fs.writeFileSync(path.join(repo, '.pipeline', name), '# ' + name + '\n\n- 内容\n');
    }
    fs.writeFileSync(path.join(repo, '.pipeline', 'task.md'),
      '# t\n\n## 非描述性记录\n\n- 全量测试命令：\`node --test "test/*.test.js"\`\n');
    const result = runLint(['--repo-root', repo], { dataRoot: path.join(dir, 'data') });
    assert.strictEqual(result.status, 1, '一项跑不起来就不该退 0');
    const record = JSON.parse(result.stdout);
    assert.strictEqual(checkById(record, 'scope').ok, false);
    assert.ok(checkById(record, 'scope').detail.trim().length > 0, 'detail 要带原始错误');
    assert.strictEqual(record.changedLines, null);
    assert.strictEqual(record.sizeBucket, null);
  });
});
