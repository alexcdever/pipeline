// 验收标准 1：齐活的仓库 → 退 0、verdict 是 ok、四项 ok、runs/ 多一份记录、task 是分支名。
// 记录落到 PIPELINE_DATA_ROOT 指的临时目录：不设它就会写进真实的系统数据目录。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runLint, git } = require('./helpers');
const { makeLintRepo } = require('./lint-fixture');

const recordName = /^\d{8}-\d{6}-.+\.json$/;

// 数据目录下的 runs/：lint 自己建，测试只读。
function runsDirOf(dataRoot) {
  const [bucket] = fs.readdirSync(path.join(dataRoot, 'projects'));
  return path.join(dataRoot, 'projects', bucket, 'runs');
}

// 跑一次 lint，再把写出来的那份记录读回来——断言用记录本身，不用标准输出。
function lintOnce(dir) {
  const { repo, branch } = makeLintRepo(dir);
  const dataRoot = path.join(dir, 'data');
  const env = { PIPELINE_DATA_ROOT: dataRoot };
  const result = runLint(['--repo-root', repo], { dataRoot });
  const runsDir = runsDirOf(dataRoot);
  const names = fs.readdirSync(runsDir);
  const records = names.map((name) => JSON.parse(fs.readFileSync(path.join(runsDir, name), 'utf8')));
  return { repo, branch, dataRoot, env, result, names, records, runsDir };
}

test('四项全过的仓库：退出码 0、verdict 是 ok、四项都 ok', () => {
  withTempDir((dir) => {
    const { result, records } = lintOnce(dir);
    assert.strictEqual(result.status, 0, '退出码 ' + result.status + '，标准错误：' + result.stderr);
    assert.strictEqual(records.length, 1);
    assert.strictEqual(records[0].verdict, 'ok');
    assert.deepStrictEqual(records[0].checks.map((c) => [c.id, c.ok]), [
      ['pipeline-files', true],
      ['scope', true],
      ['executor-full-test', true],
      ['reviewer-full-test', true],
    ]);
  });
});

test('记录落到 PIPELINE_DATA_ROOT 下，文件名与 task 字段都对', () => {
  withTempDir((dir) => {
    const { branch, names, records } = lintOnce(dir);
    assert.match(names[0], recordName, '文件名不符合 <yyyyMMdd-HHmmss>-<task>.json：' + names[0]);
    assert.strictEqual(records[0].task, branch);
    assert.strictEqual(records[0].branch, branch);
    assert.strictEqual(records[0].schema, 1);
  });
});

test('环境与规模字段：platform、node 照实填，shell 与 model 允许是 null', () => {
  withTempDir((dir) => {
    const { records } = lintOnce(dir);
    const record = records[0];
    assert.strictEqual(record.env.platform, process.platform);
    assert.strictEqual(record.env.node, process.version);
    assert.strictEqual(record.env.model, null, 'model 一律是 null：脚本不知道用了哪个模型');
    assert.ok(record.env.shell === null || typeof record.env.shell === 'string');
    assert.strictEqual(record.lintVersion, '1');
    assert.match(record.finishedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    // 夹具的任务分支只在 tools/greet.js 上加了一行。
    assert.strictEqual(record.changedLines, 1);
    assert.strictEqual(record.sizeBucket, '<50');
  });
});

test('metrics 全是 null，pending 列出全部十个键', () => {
  withTempDir((dir) => {
    const { records } = lintOnce(dir);
    const record = records[0];
    assert.deepStrictEqual(Object.keys(record.metrics), [
      'human_interrupts', 'self_decidable_questions', 'rework', 'main_context_peak_tokens',
      'subagent_token_ratio', 'skill_overhead_ratio', 'defects_caught', 'defects_escaped',
      'reviewer_false_positives', 'reviewer_findings',
    ]);
    assert.ok(Object.values(record.metrics).every((v) => v === null), '脚本不猜这些数，初始都该是 null');
    assert.deepStrictEqual(record.pending, Object.keys(record.metrics));
  });
});

test('--id 覆盖 task 字段，branch 仍是检出分支', () => {
  withTempDir((dir) => {
    const { repo, branch } = makeLintRepo(dir);
    const dataRoot = path.join(dir, 'data');
    const result = runLint(['--repo-root', repo, '--id', '自定义任务名'], { dataRoot });
    assert.strictEqual(result.status, 0, result.stderr);
    const names = fs.readdirSync(runsDirOf(dataRoot));
    assert.match(names[0], /^\d{8}-\d{6}-自定义任务名\.json$/, '实际文件名：' + names[0]);
    const record = JSON.parse(fs.readFileSync(path.join(runsDirOf(dataRoot), names[0]), 'utf8'));
    assert.strictEqual(record.task, '自定义任务名');
    assert.strictEqual(record.branch, branch);
  });
});

test('记录里的 changedLines 与 git diff --shortstat 对得上', () => {
  withTempDir((dir) => {
    const { repo, records } = lintOnce(dir);
    const shortstat = git(['diff', '--shortstat', 'main...HEAD'], repo).stdout;
    // 只取「N insertion」「N deletion」两处——shortstat 开头还有个「N file changed」。
    const numbers = (pattern) => (shortstat.match(pattern) || [0, 0]).slice(1).map(Number);
    const expected = [numbers(/(\d+) insertions?/), numbers(/(\d+) deletions?/)]
      .flat().reduce((a, b) => a + b, 0);
    assert.strictEqual(records[0].changedLines, expected, '实际 shortstat：' + shortstat.trim());
  });
});
