// 验收标准 2（回归）：不是 git 仓库的目录，桶仍是「真实路径的哈希」——与改之前算的一样。
const test = require('node:test');
const assert = require('node:assert');
const { runPaths, withTempDir, parseStdout, hashOfRealPath } = require('./helpers');

test('不是 git 仓库的临时目录，bucket 等于真实路径的哈希', () => {
  withTempDir((dir) => {
    const out = parseStdout(runPaths(['--repo-root', dir]));
    assert.strictEqual(out.bucket, hashOfRealPath(dir));
  });
});

test('不是 git 仓库的临时目录，bucket 是 16 位小写十六进制', () => {
  withTempDir((dir) => {
    assert.match(parseStdout(runPaths(['--repo-root', dir])).bucket, /^[0-9a-f]{16}$/);
  });
});
