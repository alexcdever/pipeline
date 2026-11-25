// 缺陷 B：task.md「这些地方别自己发明，照下面钉」那 5 处，每处一条能变红的测试。
// 这些测试的共同点：改坏对应实现，它们必红——审查者上一轮就是靠这个抓的漏。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { withTempDir, runLint, repoRoot } = require('./helpers');
const { makeLintRepo, commitFile } = require('./lint-fixture');

function runsDirOf(dataRoot) {
  const [bucket] = fs.readdirSync(path.join(dataRoot, 'projects'));
  return path.join(dataRoot, 'projects', bucket, 'runs');
}

// 跑一次 lint 把写出来的那份记录读回来。
// cwd 传 null 表示「让子进程的 cwd 落在临时仓库里」——验「相对谁找 SKILL.md」那类用例要靠它，
// 否则 cwd 默认是本仓库根，process.cwd() 与 __dirname/.. 恰好指向同一处，改坏了也看不出来。
function lintOnce(dir, options) {
  const { repo, branch } = makeLintRepo(dir);
  const dataRoot = path.join(dir, 'data');
  const given = options || {};
  const result = runLint(['--repo-root', repo], {
    dataRoot,
    ...given,
    cwd: given.cwd === null ? repo : given.cwd,
  });
  const runsDir = runsDirOf(dataRoot);
  const [name] = fs.readdirSync(runsDir);
  const record = JSON.parse(fs.readFileSync(path.join(runsDir, name), 'utf8'));
  return { repo, branch, dataRoot, result, record, runsDir };
}

// 钉 1：SKILL.md 相对脚本自己找。夹具把一份 version: 9.9.9 的 SKILL.md 复制进临时仓库根，
// 它是诱饵——「相对 --repo-root 找」与「相对脚本找」在这套夹具里给出的版本号不同。
//
// 光有诱饵还不够：runLint 的 cwd 默认是本仓库根，那种跑法下 process.cwd() 与 __dirname/.. 指同一个
// 地方，「改成 process.cwd() 找」照样绿。所以下面两种跑法都要断言：
//   a) cwd 是本仓库根（默认）——杀掉「相对 --repo-root 找」；
//   b) cwd 是临时仓库根，那里就摆着诱饵——杀掉「相对 process.cwd() 找」。
test('skillVersion/docHash 取自本仓库的 SKILL.md：cwd 换成带诱饵的仓库也不受影响', () => {
  const own = fs.readFileSync(path.join(repoRoot, 'SKILL.md'), 'utf8');
  const version = /^version:[ \t]*(.+?)[ \t]*$/m.exec(/^---\r?\n([\s\S]*?)\r?\n---/.exec(own)[1])[1];
  const hash = crypto.createHash('sha256').update(own).digest('hex').slice(0, 12);
  for (const cwd of ['本仓库根', '带诱饵的临时仓库根']) {
    withTempDir((dir) => {
      const { repo, record } = lintOnce(dir, cwd === '本仓库根' ? {} : { cwd: null });
      const bait = fs.readFileSync(path.join(repo, 'SKILL.md'), 'utf8');
      assert.match(bait, /^version: 9\.9\.9$/m, '诱饵夹具不在了：这条测试会失去区分力');
      assert.strictEqual(record.skillVersion, version,
        cwd + '：skillVersion 不是本仓库 SKILL.md 的 version（是 ' + JSON.stringify(record.skillVersion) + '）');
      assert.notStrictEqual(record.skillVersion, '9.9.9', cwd + '：skillVersion 读成了诱饵');
      assert.strictEqual(record.docHash, hash, cwd + '：docHash 不是本仓库 SKILL.md 全文的 sha256 前 12 位');
    });
  }
});

// 钉 2：env.shell 取 process.env.SHELL 的 basename；没有就 null，不猜。
test('env.shell：SHELL=/bin/bash 时是 bash，SHELL=/usr/local/bin/zsh 时是 zsh', () => {
  for (const [shell, expected] of [['/bin/bash', 'bash'], ['/usr/local/bin/zsh', 'zsh']]) {
    withTempDir((dir) => {
      const { record } = lintOnce(dir, { env: { SHELL: shell } });
      assert.strictEqual(record.env.shell, expected, 'SHELL=' + shell + ' 时 shell 是 ' + JSON.stringify(record.env.shell));
    });
  }
});

test('env.shell：没有 SHELL 时是 null，不猜成 pwsh', () => {
  withTempDir((dir) => {
    const { record } = lintOnce(dir, { env: { SHELL: undefined } });
    assert.strictEqual(record.env.shell, null, '没有 SHELL 时 shell 是 ' + JSON.stringify(record.env.shell));
  });
});

// 钉 3：sizeBucket 的三档边界 49 / 50 / 500 / 501。changedLines 是增删行数之和，
// 夹具分支本来就有 1 行，所以补 N-1 行就凑出恰好 N。
test('sizeBucket 边界：49→<50、50→50-500、500→50-500、501→>500', () => {
  for (const [lines, bucket] of [[49, '<50'], [50, '50-500'], [500, '50-500'], [501, '>500']]) {
    withTempDir((dir) => {
      const { repo } = makeLintRepo(dir);
      commitFile(repo, 'tools/bulk.js', 'x\n'.repeat(lines - 1), '凑够 ' + lines + ' 行');
      const dataRoot = path.join(dir, 'data');
      const result = runLint(['--repo-root', repo], { dataRoot });
      assert.strictEqual(result.status, 0, result.stderr);
      const [name] = fs.readdirSync(runsDirOf(dataRoot));
      const record = JSON.parse(fs.readFileSync(path.join(runsDirOf(dataRoot), name), 'utf8'));
      assert.strictEqual(record.changedLines, lines, 'changedLines 不是 ' + lines);
      assert.strictEqual(record.sizeBucket, bucket, lines + ' 行落到了 ' + record.sizeBucket);
    });
  }
});

// 钉 4：全量测试命令取「- 全量测试命令：」冒号后第一对反引号里的内容。
// 夹具那行后面还挂着一对 `# tests 0`：取最后一对就会把它当命令。
test('全量测试命令取第一对反引号：第二对是诱饵，不能被当成命令', () => {
  withTempDir((dir) => {
    const { repo } = makeLintRepo(dir);
    const real = 'node --test "test/*.test.js"';
    const taskText = fs.readFileSync(path.join(repo, '.pipeline', 'task.md'), 'utf8');
    assert.ok(taskText.indexOf('\u0060' + real + '\u0060') < taskText.lastIndexOf('\u0060# tests 0\u0060'),
      '夹具 task.md 里第一对反引号不是真命令、或者诱饵不在后面');
    // 只记诱饵那串：「取第一对」时它不该被认成全量测试命令。
    const onlyBait = '# reviewer\n\n- \u0060# tests 0\u0060 → 退出码 0\n';
    fs.writeFileSync(path.join(repo, '.pipeline', 'reviewer.md'), onlyBait);
    fs.writeFileSync(path.join(repo, '.pipeline', 'executor.md'), onlyBait);
    const dataRoot = path.join(dir, 'data');
    const result = runLint(['--repo-root', repo], { dataRoot });
    assert.strictEqual(result.status, 1, '只记了诱饵的记录不该算过');
    const [name] = fs.readdirSync(runsDirOf(dataRoot));
    const record = JSON.parse(fs.readFileSync(path.join(runsDirOf(dataRoot), name), 'utf8'));
    for (const id of ['executor-full-test', 'reviewer-full-test']) {
      const check = record.checks.find((c) => c.id === id);
      assert.strictEqual(check.ok, false, id + ' 把诱饵认成了命令');
      assert.ok(check.detail.includes('没记全量测试命令「' + real + '」'),
        id + ' 的 detail 里那条命令不是第一对反引号里的：' + check.detail);
    }
  });
});

// 钉 5：EVAL.md「指标口径」表的「记录键名」列要与 tools/lint.js 的 METRIC_KEYS 同名同序。
// 选「导出常量」而不是「正则读源码」：导出的是 --set 校验真正用的那份，测试与实现共用
// 一个事实源，实现改写法（换行、合并成箭头函数）也不会让测试假红。
test('EVAL.md「指标口径」的「记录键名」列与 tools/lint.js 的 METRIC_KEYS 同名同序', () => {
  const { METRIC_KEYS } = require(path.join(repoRoot, 'tools', 'lint.js'));
  const text = fs.readFileSync(path.join(repoRoot, 'EVAL.md'), 'utf8');
  const section = /^## 指标口径[\s\S]*?(?=^## )/m.exec(text);
  assert.ok(section, 'EVAL.md 里找不到「## 指标口径」一节');
  const rows = section[0].split(/\r?\n/).filter((line) => /^\|/.test(line.trim()));
  const header = rows[0].split('|').map((cell) => cell.trim());
  const column = header.indexOf('记录键名');
  assert.ok(column > 0, '「指标口径」表里没有「记录键名」列，表头是：' + rows[0]);
  const keys = rows.slice(1)
    .filter((row) => !/^\|[\s|:-]+\|$/.test(row.trim()))
    .map((row) => row.split('|')[column].trim().replace(/`/g, ''));
  assert.deepStrictEqual(keys, METRIC_KEYS, 'EVAL.md 的记录键名与 METRIC_KEYS 对不上');
});
