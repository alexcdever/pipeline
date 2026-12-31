// scope_check：作废提交的豁免只覆盖它自己碰过的文件，不能豁免之后提交新增的越界文件。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { withTempDir, git } = require('./helpers');

const script = path.join(__dirname, '..', 'tools', 'scope_check.js');

function run(worktree, base) {
  const r = spawnSync(process.execPath, [script, '--worktree', worktree, '--base', base], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
function commitFile(repo, file, content, msg) {
  const full = path.join(repo, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  git(['add', file], repo);
  git(['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', msg], repo);
  return git(['rev-parse', 'HEAD'], repo).stdout.trim();
}

test('scope_check：作废提交自己的文件被豁免，之后的越界文件仍算越界', () => {
  withTempDir((dir) => {
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(repo);
    git(['init', '-q', '-b', 'main'], repo);
    commitFile(repo, 'tools/a.txt', 'a\n', 'base');
    git(['checkout', '-q', '-b', 'task'], repo);
    const dep = commitFile(repo, 'old.txt', 'old\n', 'deprecated commit');
    commitFile(repo, 'tools/b.txt', 'b\n', 'in scope');
    commitFile(repo, 'outside.txt', 'x\n', 'later out of scope');
    fs.mkdirSync(path.join(repo, '.pipeline'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.pipeline', 'task.md'), [
      '# t', '', '```scope', 'tools/', '```', '', '```deprecated-commits', dep, '```', '',
    ].join('\n'));
    const out = run(repo, 'main');
    assert.ok(out.onlyDeprecated.includes('old.txt'), '作废提交自己的文件应只在 onlyDeprecated：' + JSON.stringify(out));
    assert.ok(out.outOfScope.includes('outside.txt'), '作废提交之后新增的越界文件必须被拦：' + JSON.stringify(out));
    assert.ok(!out.outOfScope.includes('old.txt'));
    assert.strictEqual(out.verdict, 'out-of-scope');
  });
});


test('scope_check：作废提交碰过的文件之后又被改过，不再豁免', () => {
  withTempDir((dir) => {
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(repo);
    git(['init', '-q', '-b', 'main'], repo);
    commitFile(repo, 'tools/a.txt', 'a\n', 'base');
    git(['checkout', '-q', '-b', 'task'], repo);
    const dep = commitFile(repo, 'other', 'old\n', 'deprecated');
    commitFile(repo, 'other', 'new\n', 'later change to same file');
    fs.mkdirSync(path.join(repo, '.pipeline'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.pipeline', 'task.md'), [
      '# t', '', '```scope', 'tools/', '```', '', '```deprecated-commits', dep, '```', '',
    ].join('\n'));
    const out = run(repo, 'main');
    assert.ok(out.outOfScope.includes('other'), '被后续提交改过的作废文件必须算越界：' + JSON.stringify(out));
    assert.ok(!out.onlyDeprecated.includes('other'));
    assert.strictEqual(out.verdict, 'out-of-scope');
  });
});
