// 验收标准 2：同一仓库连跑两次，bucket 相同，且是 16 位小写十六进制。
const test = require('node:test');
const assert = require('node:assert');
const { projectBucket } = require('../tools/paths.js');
const { repoRoot, runPaths, parseStdout } = require('./helpers');

test('连跑两次 --repo-root，两次的 bucket 相同', () => {
  const first = runPaths(['--repo-root', repoRoot]);
  const second = runPaths(['--repo-root', repoRoot]);
  assert.strictEqual(first.status, 0, first.stderr);
  assert.strictEqual(second.status, 0, second.stderr);
  assert.strictEqual(parseStdout(first).bucket, parseStdout(second).bucket);
});

test('bucket 是 16 位小写十六进制', () => {
  const out = parseStdout(runPaths(['--repo-root', repoRoot]));
  assert.match(out.bucket, /^[0-9a-f]{16}$/);
});

test('CLI 打印的 bucket 与 require 进来的 projectBucket 一致', () => {
  const out = parseStdout(runPaths(['--repo-root', repoRoot]));
  assert.strictEqual(out.bucket, projectBucket(repoRoot));
});
