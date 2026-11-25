// 验收标准 4：不带 --repo-root 跑 CLI → 退出码 2，标准错误里有用法提示。
// 退出码 2 是「用法错误」这一档，和「跑成了但结果不对」（退出码 0 的错 JSON）要分得开。
const test = require('node:test');
const assert = require('node:assert');
const { runPaths } = require('./helpers');

test('不带 --repo-root 时退出码是 2，且不打印半个 JSON', () => {
  const result = runPaths([]);
  assert.strictEqual(result.status, 2, '实际退出码 ' + result.status + '，标准错误：' + result.stderr);
  assert.strictEqual(result.stdout.trim(), '', '用法错误时标准输出应当是空的');
});

test('不带 --repo-root 时标准错误里含 usage:', () => {
  const result = runPaths([]);
  assert.match(result.stderr, /usage:/);
});
