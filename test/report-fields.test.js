// 验收标准 9：「上报字段」一节只能有 EVAL.md 白名单里的键，且不能漏出临时路径。
// 报告的其它节可以写记录文件名；这一节是给下一轮 issue 通道直接抄的，混进路径就抄错了。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTempDir, runReport } = require('./helpers');
const { makeReportRepo, reportsDirOf, writeRuns, dayEntries } = require('./report-fixture');
const { sectionReportFields } = require('../tools/report');

// EVAL.md「上报内容白名单」：12 个键，写死在这里，别从实现里 import（那样实现写错也测不出来）。
const WHITELIST = [
  'rule_id', 'consecutive_tasks', 'ratio', 'skill_version', 'doc_hash', 'lint_version',
  'platform', 'shell', 'model', 'size_bucket', 'other_rule_id', 'human_decision',
];

function reportOf(dataRoot, repo) {
  const result = runReport(['--repo-root', repo], { dataRoot });
  const dir = reportsDirOf(dataRoot, repo);
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
  const text = names.length ? fs.readFileSync(path.join(dir, names[names.length - 1]), 'utf8') : '';
  return { result, text, names };
}

function sectionOf(text, title) {
  const start = text.indexOf('## ' + title);
  assert.notStrictEqual(start, -1, '报告里找不到「## ' + title + '」：\n' + text);
  const next = text.indexOf('\n## ', start + 3);
  return next === -1 ? text.slice(start) : text.slice(start, next);
}

// 「上报字段」一节里出现的键（每条是「- key: value」）。
function keysOf(section) {
  const keys = [];
  for (const line of section.split('\n')) {
    const match = /^- ([A-Za-z_][A-Za-z0-9_]*): /.exec(line);
    if (match) keys.push(match[1]);
  }
  return keys;
}

test('命中多条时，「上报字段」里的键全部来自白名单', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    // 一次凑出逃逸缺陷 + 主上下文超支 + 审查者误报三条命中，字段最多。
    const entries = dayEntries(20, {
      7: { metrics: { defects_escaped: 2 } },
      9: { metrics: { main_context_peak_tokens: 9000 } },
      11: { metrics: { reviewer_findings: 10, reviewer_false_positives: 4 } },
    });
    for (let i = 0; i < entries.length; i++) {
      if (i % 3 !== 0) entries[i].record.metrics.main_context_peak_tokens = 1000;
    }
    writeRuns(dataRoot, repo, entries);
    const { result, text } = reportOf(dataRoot, repo);
    assert.strictEqual(result.status, 1, '这一轮该有命中；退出码 ' + result.status + '\n' + result.stderr);
    const keys = keysOf(sectionOf(text, '上报字段'));
    assert.ok(keys.length > 0, '命中这么多条却没有上报字段：\n' + text);
    for (const key of keys) {
      assert.ok(WHITELIST.includes(key), '「' + key + '」不在白名单里：\n' + sectionOf(text, '上报字段'));
    }
  });
});

// 白名单不是摆设：喂一个带越界键的命中，渲染必须当场炸——这是写代码的人犯错，
// 不能悄悄丢字段，更不能让超白名单的键流进「上报字段」一节。
test('fields 里出现白名单外的键 → 渲染直接抛错', () => {
  const hits = [{
    signal: '测试信号',
    fields: { rule_id: 'x', report_should_not_carry_this: 'leak' },
  }];
  assert.throws(() => sectionReportFields(hits), /report_should_not_carry_this/);
});

// 反方向：REPORT_KEYS 里删掉一个现在会写的键，有测试得跟着红——上面那条集成测试
// 断言「键全在白名单」，白名单缩水后现有键就出不来了。
test('白名单里的每个键都被某条命中写过（删一个键就有测试红）', () => {
  const hits = [{
    signal: '测试信号',
    fields: {
      rule_id: 'x', consecutive_tasks: 3, ratio: 1.5, skill_version: 'v', doc_hash: 'h',
      lint_version: 'l', platform: 'p', shell: 's', model: 'm', size_bucket: 'b',
      other_rule_id: 'o', human_decision: 'd',
    },
  }];
  // 十二键全给一遍，不该抛——抛了就说明白名单比实际写的键少了。
  const lines = sectionReportFields(hits).join('\n');
  for (const key of WHITELIST) {
    assert.ok(lines.includes('- ' + key + ':'), '白名单键 ' + key + ' 渲染不出来：\n' + lines);
  }
});

test('报告全文不含 --repo-root 指向的临时路径与数据目录路径', () => {
  withTempDir((dir) => {
    const repo = makeReportRepo(dir);
    const dataRoot = path.join(dir, 'data');
    writeRuns(dataRoot, repo, dayEntries(20, { 7: { metrics: { defects_escaped: 2 } } }));
    const { text } = reportOf(dataRoot, repo);
    assert.ok(!text.includes(repo), '报告里漏出了临时仓库路径：\n' + text);
    assert.ok(!text.includes(dataRoot), '报告里漏出了数据目录路径：\n' + text);
  });
});
