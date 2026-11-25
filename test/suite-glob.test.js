// 全量测试命令是 node --test "test/*.test.js"，靠 node 自己展开 glob。两个坑都在这里守着：
// 一、glob 一个文件都没匹配到时 node 退 0 并打印 # tests 0——所以要看 # tests 这个数；
// 二、test/ 下的共用小工具与夹具（helpers.js、lint-fixture.js）文件名不带 .test，不该被当成测试跑。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { repoRoot } = require('./helpers');

const testDir = path.join(repoRoot, 'test');
const entries = fs.readdirSync(testDir, { withFileTypes: true });
const testFiles = entries.filter((e) => e.isFile() && e.name.endsWith('.test.js')).map((e) => e.name).sort();

// 静态数一遍所有测试文件里声明的 test(...) 条数：不 spawn、不递归跑测试套件。
function declaredTests() {
  let n = 0;
  for (const name of testFiles) {
    const text = fs.readFileSync(path.join(testDir, name), 'utf8');
    n += (text.match(/^test\(/gm) || []).length;
  }
  return n;
}

test('test/*.test.js 匹配到的文件不是空的，声明了至少 20 条测试', () => {
  assert.ok(testFiles.length >= 5, '只找到 ' + testFiles.length + ' 个测试文件：' + testFiles.join('、'));
  const declared = declaredTests();
  assert.ok(declared >= 20, '测试文件里只声明了 ' + declared + ' 条 test(...)，全量跑出来的 # tests 会不足 20');
});

test('共用小工具与夹具的文件名不带 .test，不会被 glob 当测试跑', () => {
  for (const name of ['helpers.js', 'lint-fixture.js']) {
    assert.ok(fs.existsSync(path.join(testDir, name)), '找不到 ' + name);
    assert.strictEqual(testFiles.includes(name), false, name + ' 会被 glob 匹配到，当成测试文件跑');
  }
});

test('test/ 是平铺的一层：没有子目录里的 *.test.js 被 glob 漏掉', () => {
  const nested = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    for (const name of fs.readdirSync(path.join(testDir, entry.name))) {
      if (name.endsWith('.test.js')) nested.push(entry.name + '/' + name);
    }
  }
  assert.deepStrictEqual(nested, [], 'glob 只匹配平铺一层，这些文件不会被跑到：' + nested.join('、'));
});
