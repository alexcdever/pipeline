// 验收标准 4：设了 PIPELINE_DATA_ROOT → dataRoot/projectDir/runsDir 都在它下面；
// 不设 → 与原来完全一致（按平台算，桶算法不变）。它是给测试用的，正常使用不该设。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { withTempDir, runPaths, parseStdout, hashOfRealPath } = require('./helpers');

// 独立按平台规则算一遍「不设环境变量时 dataRoot 该是什么」，不调实现。
function platformDataRoot() {
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'pipeline');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'pipeline');
  }
  return path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'pipeline');
}

test('设了 PIPELINE_DATA_ROOT：三个路径都在它下面，桶结构照旧', () => {
  withTempDir((dir) => {
    const override = path.join(dir, 'data');
    const out = parseStdout(runPaths(['--repo-root', dir], { env: { PIPELINE_DATA_ROOT: override } }));
    assert.strictEqual(out.dataRoot, override);
    assert.strictEqual(out.projectDir, path.join(override, 'projects', hashOfRealPath(dir)));
    assert.strictEqual(out.runsDir, path.join(out.projectDir, 'runs'));
    assert.strictEqual(out.reportsDir, path.join(out.projectDir, 'reports'));
    assert.strictEqual(out.baselineFile, path.join(out.projectDir, 'baseline.json'));
    assert.strictEqual(out.bucket, hashOfRealPath(dir), '桶算法不许跟着变');
  });
});

test('设了 PIPELINE_DATA_ROOT 时 --ensure 只在那下面建目录', () => {
  withTempDir((dir) => {
    const override = path.join(dir, 'data');
    const out = parseStdout(runPaths(['--repo-root', dir, '--ensure'], { env: { PIPELINE_DATA_ROOT: override } }));
    try {
      assert.ok(fs.statSync(out.runsDir).isDirectory(), 'runsDir 没建出来：' + out.runsDir);
      assert.ok(out.runsDir.startsWith(path.resolve(override) + path.sep), '建到外面去了：' + out.runsDir);
    } finally {
      fs.rmSync(override, { recursive: true, force: true });
    }
  });
});

test('不设 PIPELINE_DATA_ROOT：dataRoot 与平台规则算出来的一致', () => {
  const out = parseStdout(runPaths(['--repo-root', process.cwd()], { env: { PIPELINE_DATA_ROOT: undefined } }));
  assert.strictEqual(out.dataRoot, platformDataRoot());
  assert.ok(out.projectDir.startsWith(path.resolve(platformDataRoot()) + path.sep),
    'projectDir 不在 dataRoot 下：' + out.projectDir);
});

test('设与不设只差 dataRoot 那一层，桶与文件名不变', () => {
  withTempDir((dir) => {
    const withVar = parseStdout(runPaths(['--repo-root', dir], { env: { PIPELINE_DATA_ROOT: path.join(dir, 'data') } }));
    const without = parseStdout(runPaths(['--repo-root', dir], { env: { PIPELINE_DATA_ROOT: undefined } }));
    assert.strictEqual(withVar.bucket, without.bucket);
    assert.strictEqual(path.join(withVar.dataRoot, 'projects', withVar.bucket),
      withVar.projectDir);
    assert.strictEqual(path.join(without.dataRoot, 'projects', without.bucket),
      without.projectDir);
  });
});
