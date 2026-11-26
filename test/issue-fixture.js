// issue.js 的测试夹具：造报告文本、造桶目录、读 issues 记账。
// 文件名不带 .test，所以 node --test "test/*.test.js" 不会把它当测试文件跑。
//
// 报告直接用 fs.writeFileSync 写进 reports/，不真跑一遍 report.js：issue 要解析的是
// 「## 上报字段」这一节的固定形状，report 自己怎么算命中是 report 的测试的事。
const fs = require('node:fs');
const path = require('node:path');
const { git } = require('./helpers');
const { makeReportRepo, bucketDirOf, reportsDirOf } = require('./report-fixture');

// 一条命中：信号、字段（值为 null 的键不写进报告）、判据（写进「命中要上报的信号」表）。
function hitOf(signal, fields, criterion) {
  return { signal, fields, criterion: criterion || null };
}

// 造一份与 tools/report.js 的 renderReport 同形的报告：六节标题固定，
// 「上报字段」一节是 issue 唯一要解析的部分。
function reportTextOf(hits) {
  const list = hits || [];
  const lines = ['# 跨任务报告', '', '## 结论', ''];
  lines.push(list.length ? '命中 ' + list.length + ' 条要上报的信号。' : '没有命中要上报的信号。', '');
  lines.push('## 命中要上报的信号', '');
  if (!list.length) {
    lines.push('没有。', '');
  } else {
    lines.push('| 信号 | 判据 | 实际值 | 证据（记录文件名） | 归因指向 |');
    lines.push('|---|---|---|---|---|');
    for (const hit of list) {
      lines.push('| ' + hit.signal + ' | ' + (hit.criterion || '判据未写') + ' | 测试值 | 20260101-120000-task.json | 测试归因 |');
    }
    lines.push('');
  }
  lines.push('## 判不了的信号', '', '| 信号 | 为什么判不了 |', '|---|---|', '');
  lines.push('## 基线状态', '', '- 窗口：空，共 0 份', '');
  lines.push('## 不完整记录', '', '无。', '');
  lines.push('## 上报字段', '');
  if (!list.length) {
    lines.push('没有命中，没有要上报的字段。', '');
  } else {
    for (const [i, hit] of list.entries()) {
      lines.push('### 命中 ' + (i + 1) + '：' + hit.signal);
      lines.push('');
      for (const [key, value] of Object.entries(hit.fields)) {
        if (value === undefined || value === null) continue;
        lines.push('- ' + key + ': ' + value);
      }
      lines.push('');
    }
  }
  return lines.join('\n') + '\n';
}

// 临时仓库：git init 过（桶算法要它），可选地加一个 origin 远端。
function makeIssueRepo(dir, remote) {
  const repo = makeReportRepo(dir);
  if (remote !== undefined && remote !== null) git(['remote', 'add', 'origin', remote], repo);
  return repo;
}

function writeReportText(dataRoot, repo, text, name) {
  const dir = reportsDirOf(dataRoot, repo);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name || '20260101-120000.md');
  fs.writeFileSync(file, text);
  return file;
}

function issuesDirOf(dataRoot, repo) {
  return path.join(bucketDirOf(dataRoot, repo), 'issues');
}

function ledgerFileOf(dataRoot, repo) {
  return path.join(bucketDirOf(dataRoot, repo), 'issues.json');
}

function readLedger(dataRoot, repo) {
  const file = ledgerFileOf(dataRoot, repo);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

function draftNamesOf(dataRoot, repo) {
  const dir = issuesDirOf(dataRoot, repo);
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
}

// 标准输出里那一行链接。别的行（摘要、已生成过的提示）不算。
function urlLineOf(stdout) {
  const line = String(stdout).split('\n').find((text) => text.startsWith('https://github.com/'));
  if (line === undefined) throw new Error('标准输出里没有 GitHub 链接：\n' + stdout);
  return line.trim();
}

// 拆开预填链接，顺带按标准百分号译码：这一步不借助 URL/URLSearchParams，
// 否则「空格被写成 +」这类错误会被它们的宽松解析掩盖掉。
function paramsOf(url) {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/issues\/new\?title=([^&]*)&body=([\s\S]*)$/.exec(url);
  if (!match) throw new Error('不是 GitHub 预填 issue 链接：' + url);
  return {
    slug: match[1] + '/' + match[2],
    rawTitle: match[3],
    rawBody: match[4],
    title: decodeURIComponent(match[3]),
    body: decodeURIComponent(match[4]),
  };
}

// 目录里每个文件的相对路径 → 内容，用来验「一个字节都不改」。
function snapshotOf(dirs) {
  const snapshot = {};
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      if (fs.statSync(file).isFile()) snapshot[file] = fs.readFileSync(file, 'utf8');
    }
  }
  return snapshot;
}

module.exports = {
  hitOf, reportTextOf, makeIssueRepo, writeReportText,
  issuesDirOf, ledgerFileOf, readLedger, draftNamesOf, urlLineOf, paramsOf, snapshotOf,
};
