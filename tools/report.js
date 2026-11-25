#!/usr/bin/env node
// report —— 从 runs/ 的逐任务记录算滚动基线，照 EVAL.md「上报判定」判出该上报的信号，写一份待审草稿。只做确定性动作。
// 用法: node tools/report.js --repo-root <path>
// 退出码: 0 没命中要上报的信号 / 1 有命中 / 2 用法错误、没有记录、或记录坏了
// 报告落在 require('./paths').projectDir(repoRoot)/reports/ 下，新写不覆盖；runs/ 只读，一个字节都不改。
const fs = require('node:fs');
const path = require('node:path');
const paths = require('./paths');
const { METRIC_KEYS } = require('./lint');

const USAGE = 'usage: node tools/report.js --repo-root <path>';

const WINDOW_SIZE = 20;

// 只认 --repo-root；别的写法一律按用法错误处理。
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

function runsDirOf(repoRoot) {
  return path.join(paths.projectDir(repoRoot), 'runs');
}

function runFilesOf(dir) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter((name) => name.endsWith('.json')).sort();
}

// 记录是后面跨任务判断用的：读不动就点名哪个文件、退 2，别吐一段栈让人以为脚本自己崩了。
// 报错必须是一行：JSON.parse 的消息里可能带换行与输入片段，压成一行才不会看着像栈。
function readRecords(runsDir, names) {
  return names.map((name) => {
    const file = path.join(runsDir, name);
    try {
      return { name, record: JSON.parse(fs.readFileSync(file, 'utf8')) };
    } catch (error) {
      const reason = String(error && error.message ? error.message : error).replace(/\s*\r?\n\s*/g, ' ');
      console.error('记录不是合法 JSON：' + file + '（' + reason + '）');
      process.exit(2);
    }
    return null;
  });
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

  const runsDir = runsDirOf(repoRoot);
  const names = runFilesOf(runsDir);
  if (!names.length) {
    console.error('还没有记录，先跑一次 lint');
    process.exit(2);
  }
  readRecords(runsDir, names);
  process.exit(0);
}

module.exports = { METRIC_KEYS, WINDOW_SIZE, parseArgs };

if (require.main === module) main();
