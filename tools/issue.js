#!/usr/bin/env node
// issue —— 把跨任务报告「上报字段」里的命中变成待人确认的预填 issue 链接与草稿。只做确定性动作。
// 用法: node tools/issue.js --repo-root <path> [--repo <owner/name>] [--force]
// 退出码: 0 没有新草稿 / 1 生成了新草稿 / 2 用法错误、没有报告、报告坏了、记账坏了、取不到仓库
const fs = require('node:fs');
const path = require('node:path');
const paths = require('./paths');

const USAGE = 'usage: node tools/issue.js --repo-root <path> [--repo <owner/name>] [--force]';

// 只认 --repo-root；别的写法一律按用法错误处理（--help 也不实现）。
function parseArgs(argv) {
  const opts = { repoRoot: null };
  const valued = new Map([['--repo-root', 'repoRoot']]);
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    const field = valued.get(token);
    if (!field) return { error: '识别不了的参数：' + token };
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) return { error: token + ' 缺少值' };
    opts[field] = value;
    i++;
  }
  return { opts };
}

// 最新那份报告 = 文件名字典序最后一个 .md。时间戳前缀就是时间序，report.js 的
// -2/-3 后缀排在无后缀的那份之后，所以「最后」也确实是最新写的那份。
function latestReportFile(reportsDir) {
  let names;
  try {
    names = fs.readdirSync(reportsDir);
  } catch {
    return null;
  }
  const reports = names.filter((name) => name.endsWith('.md')).sort();
  return reports.length ? path.join(reportsDir, reports[reports.length - 1]) : null;
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error) {
    console.error(USAGE);
    console.error(parsed.error);
    process.exit(2);
  }
  const { opts } = parsed;

  let repoRoot;
  try {
    repoRoot = fs.realpathSync(opts.repoRoot || process.cwd());
  } catch {
    console.error('--repo-root 不存在或不可读: ' + (opts.repoRoot || process.cwd()));
    process.exit(2);
  }

  const reportFile = latestReportFile(path.join(paths.projectDir(repoRoot), 'reports'));
  if (reportFile === null) {
    console.error('还没有报告，先跑一次 report');
    process.exit(2);
  }

  process.exit(0);
}

module.exports = { USAGE, parseArgs, latestReportFile };

if (require.main === module) main();
