#!/usr/bin/env node
// structure_tools —— 把结构判据的三个工具（crapper / dryer / mutator）并排装进 <worktree>/.pipeline/tools/。
// 用法: node tools/structure_tools.js --worktree <worktree 路径> [--update] [--source <同机已有克隆的父目录>] [--offline] [--seed-cache]
//   --source: 不联网，从本地已有的克隆（该目录下含 crapper/、dryer/、mutator/ 三个仓库）复制过来；
//             .venv 里 editable 安装的绝对路径会改写到新位置，来源目录与提交号会记进输出。
//   --offline: 不尝试 git clone，只从 --source 或共享缓存复制。
//   --seed-cache: 本趟成功之后的三个仓库另存一份到共享缓存（.venv 路径改指缓存），供以后离线/克隆失败时复制。
// 共享缓存目录：<git-common-dir>/pipeline/cache/structure-tools（同一仓库的所有 worktree 共用，
// 不同仓库隔离）。$PIPELINE_STRUCTURE_CACHE 只给测试用；正常运行不设，也不读 ~/.cache / LOCALAPPDATA。
// git clone 失败时自动回退用它。
// 输出: JSON { target, cache, tools: [{name,url,dir,commit,reusedFrom?,venvPathsRewritten?,prepared?,dependencyFallback?}], errors }
// 退出码: 0 成功 / 1 有仓库失败 / 2 用法错误
const { spawnSync } = require('node:child_process');
const {
  existsSync, mkdirSync, cpSync, readdirSync, readFileSync, writeFileSync, statSync, lstatSync, rmSync,
} = require('node:fs');
const { join, resolve } = require('node:path');
const paths = require('./paths');

const REPOS = [
  { name: 'crapper', url: 'https://github.com/unclebob/crapper.git' },
  { name: 'dryer', url: 'https://github.com/unclebob/dryer.git' },
  { name: 'mutator', url: 'https://github.com/unclebob/mutator.git' },
];

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : def;
}
function git(dir, args) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(String(r.stderr || r.stdout || 'git failed').trim().split('\n')[0]);
  return String(r.stdout).trim();
}
function defaultCacheDir(worktree) {
  if (process.env.PIPELINE_STRUCTURE_CACHE) return resolve(process.env.PIPELINE_STRUCTURE_CACHE);
  return paths.cacheStructureDir(worktree);
}

// 把 .venv 里指向旧位置的 editable 路径与脚本 shebang 改写指向新目录
function rewriteVenv(dir, fromDir) {
  const venv = join(dir, '.venv');
  if (!existsSync(venv)) return 0;
  if (lstatSync(venv).isSymbolicLink()) throw new Error('.venv 必须是实体目录');
  let n = 0;
  const rewriteFile = (f) => {
    let buf;
    try { buf = readFileSync(f); } catch { return; }
    if (buf.includes(0)) return; // 二进制跳过
    const s = buf.toString('utf8');
    if (!s.includes(fromDir)) return;
    writeFileSync(f, s.split(fromDir).join(dir), 'utf8');
    n++;
  };
  for (const lib of ['lib', 'Lib']) {
    const libDir = join(venv, lib);
    if (!existsSync(libDir)) continue;
    for (const py of lib === 'Lib' ? [''] : readdirSync(libDir)) {
      const site = join(libDir, py, 'site-packages');
      if (!existsSync(site)) continue;
      for (const f of readdirSync(site)) if (f.endsWith('.pth')) rewriteFile(join(site, f));
    }
  }
  const binDir = join(venv, process.platform === 'win32' ? 'Scripts' : 'bin');
  if (existsSync(binDir)) {
    for (const f of readdirSync(binDir)) {
      try { if (statSync(join(binDir, f)).isFile()) rewriteFile(join(binDir, f)); } catch {}
    }
  }
  return n;
}

// mutator 从同级 crapper 加载解析器。只有仍调用旧接口的版本需要约束依赖。
function needsDownload(dir, name) {
  const helper = name === 'dryer' ? join(dir, 'src/dryer/treesitter.py')
    : join(dir, '../crapper/src/crapper/languages/treesitter.py');
  if (!existsSync(helper)) return false;
  const imports = [...readFileSync(helper, 'utf8').matchAll(/from\s+tree_sitter_language_pack\s+import\s*(\([^)]*\)|[^\n]*)/gs)].map((x) => x[1]).join(' ');
  return /\bdownload\b/.test(imports);
}

function prepareTool(dir, name, offline, update) {
  const venv = join(dir, '.venv');
  if (existsSync(venv) && lstatSync(venv).isSymbolicLink()) throw new Error('.venv 必须是实体目录');
  const win = process.platform === 'win32';
  const python = join(venv, win ? 'Scripts/python.exe' : 'bin/python');
  const run = (cmd, args) => {
    const r = spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', timeout: 120000,
      env: { ...process.env, PYTHONPATH: '', PYTHONHOME: '', PIP_DISABLE_PIP_VERSION_CHECK: '1' } });
    if (r.status !== 0) throw new Error(r.error?.message || String(r.stderr || r.stdout || '退出码 ' + r.status).trim().split(/\r?\n/).slice(-2).join(' '));
  };
  const install = (requirement) => {
    const args = ['-I', '-m', 'pip', 'install', '--quiet', '-e', '.'];
    if (requirement) args.push(requirement);
    run(python, args);
  };
  const fresh = !existsSync(python);
  if (fresh && !offline) run(win ? 'python' : 'python3', ['-m', 'venv', venv]);
  const legacy = needsDownload(dir, name);
  const api = 'from tree_sitter_language_pack import ' + (legacy ? 'download, get_parser' : 'get_parser');
  const probe = () => {
    run(python, ['-I', '-c', api]);
    run(python, ['-I', '-c', 'import sys, pathlib, ' + name + '; sys.exit(0 if pathlib.Path(' + name + '.__file__).resolve().is_relative_to(pathlib.Path.cwd().resolve()) else "工具指向旧目录")']);
    run(python, ['-I', '-m', name, '--help']);
  };
  const result = { prepared: true, python };
  if (!fresh) {
    try { probe(); if (!update) return result; }
    catch (e) { if (offline) throw new Error('离线环境不可用：' + e.message); }
  } else if (offline) {
    throw new Error('离线缺少可用的 .venv，请先联网运行 --seed-cache');
  }
  if (legacy) result.dependencyFallback = 'tree-sitter-language-pack<2';
  install(result.dependencyFallback);
  probe();
  return result;
}

function main() {
  const wt = arg('worktree');
  const update = process.argv.includes('--update');
  const offline = process.argv.includes('--offline');
  const seedCache = process.argv.includes('--seed-cache');
  const sourceArg = arg('source');
  if (!wt || (update && (offline || sourceArg))) {
    console.error('usage: node tools/structure_tools.js --worktree <worktree path> [--update] [--source <dir>] [--offline] [--seed-cache]');
    process.exit(2);
  }
  const root = resolve(wt);
  if (!existsSync(root)) {
    console.error('worktree 不存在：' + root);
    process.exit(2);
  }
  const source = sourceArg ? resolve(sourceArg) : null;
  if (source && !existsSync(source)) {
    console.error('--source 目录不存在：' + source);
    process.exit(2);
  }
  let cacheDir;
  try {
    cacheDir = defaultCacheDir(root);
  } catch (e) {
    console.error('取不到共享缓存目录（' + e.message + '）；worktree 必须在 git 仓库里');
    process.exit(2);
  }
  const target = join(root, '.pipeline', 'tools');
  mkdirSync(target, { recursive: true });
  const out = { target, cache: cacheDir, tools: [], errors: [] };
  for (const repo of REPOS) {
    const dir = join(target, repo.name);
    try {
      let reusedFrom = null;
      let rewritten = 0;
      const copyFrom = (fromDir, label) => {
        if (!existsSync(join(fromDir, '.git'))) throw new Error(label + ' 下没有 ' + repo.name + ' 的克隆');
        cpSync(fromDir, dir, { recursive: true, dereference: false, verbatimSymlinks: true });
        rewritten = rewriteVenv(dir, fromDir);
        reusedFrom = fromDir;
      };
      if (!existsSync(join(dir, '.git'))) {
        if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
        if (source) {
          copyFrom(join(source, repo.name), '--source');
        } else if (offline) {
          copyFrom(join(cacheDir, repo.name), '缓存');
        } else {
          try {
            git(target, ['clone', '--quiet', repo.url, dir]);
          } catch (cloneErr) {
            if (existsSync(join(cacheDir, repo.name, '.git'))) copyFrom(join(cacheDir, repo.name), '缓存');
            else throw cloneErr;
          }
        }
      } else if (update) {
        git(dir, ['fetch', '--quiet', 'origin']);
        const branch = git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
        git(dir, ['reset', '--hard', 'origin/' + branch]);
      }
      const item = { name: repo.name, url: repo.url, dir, commit: git(dir, ['rev-parse', 'HEAD']) };
      if (reusedFrom) { item.reusedFrom = reusedFrom; item.venvPathsRewritten = rewritten; }
      try {
        Object.assign(item, prepareTool(dir, repo.name, offline || !!source, update));
      } catch (prepErr) {
        item.error = prepErr.message;
        out.errors.push({ name: repo.name, error: prepErr.message });
      }
      out.tools.push(item);
    } catch (e) {
      out.errors.push({ name: repo.name, error: e.message });
    }
  }
  if (seedCache && !out.errors.length && out.tools.length === REPOS.length) {
    mkdirSync(cacheDir, { recursive: true });
    for (const t of out.tools) {
      const dst = join(cacheDir, t.name);
      if (existsSync(dst)) rmSync(dst, { recursive: true, force: true });
      cpSync(t.dir, dst, { recursive: true, dereference: false, verbatimSymlinks: true });
      rewriteVenv(dst, t.dir);
    }
  }
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.errors.length ? 1 : 0);
}

module.exports = { rewriteVenv, needsDownload, REPOS, defaultCacheDir };

if (require.main === module) main();