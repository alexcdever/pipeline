const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { collectLinks } = require('../tools/cleanup.js');

test('collectLinks 只收 worktree 自己的链接，不顺着链接进入主树', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cleanup-links-'));
  try {
    const outside = path.join(base, 'outside');
    fs.mkdirSync(path.join(outside, 'inner'), { recursive: true });
    fs.writeFileSync(path.join(outside, 'inner', 'f.txt'), 'x');
    fs.symlinkSync(path.join(outside, 'inner', 'f.txt'), path.join(outside, 'inner', 'deep-link'));

    const wt = path.join(base, 'wt');
    fs.mkdirSync(path.join(wt, 'sub'), { recursive: true });
    fs.symlinkSync(outside, path.join(wt, 'node_modules')); // 像指到主树/共享目录的 node_modules
    fs.symlinkSync(path.join(wt, 'sub'), path.join(wt, 'sub', 'loop'));

    const links = collectLinks(wt);
    assert.ok(links.includes(path.join(wt, 'node_modules')));
    assert.ok(links.includes(path.join(wt, 'sub', 'loop')));
    assert.ok(!links.some((l) => l.includes('outside')), '不能把链接目标里的链接当成本树的');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
