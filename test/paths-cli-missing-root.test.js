// 验收标准 5：--repo-root 指向一个不存在的路径 → 退出码 2。
// 路径不存在算用法错误，不能当成「空仓库」继续算出一个桶。
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { runPaths, withTempDir } = require('./helpers');

test('--repo-root 指向不存在的路径时退出码是 2', () => {
  withTempDir((dir) => {
    const missing = path.join(dir, 'not-here');
    const result = runPaths(['--repo-root', missing]);
    assert.strictEqual(result.status, 2, '实际退出码 ' + result.status + '，标准错误：' + result.stderr);
    assert.strictEqual(result.stdout.trim(), '', '路径不存在时不该打印 JSON');
  });
});
