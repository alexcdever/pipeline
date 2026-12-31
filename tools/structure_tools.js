#!/usr/bin/env node
// structure_tools —— 把结构判据的三个工具（crapper / dryer / mutator）并排装进 <worktree>/.pipeline/tools/。
// 用法: node tools/structure_tools.js --worktree <worktree 路径> [--update] [--source <同机已有克隆的父目录>] [--offline] [--seed-cache]
//   --source: 不联网，从本地已有的克隆（该目录下含 crapper/、dryer/、mutator/ 三个仓库）复制过来；
//             .venv 里 editable 安装的绝对路径会改写到新位置，来源目录与提交号会记进输出。
//   --offline: 不尝试 git clone，只从 --source 或共享缓存复制（语法包缓存也随共享缓存走，见下）。
//   --seed-cache: 本趟成功之后的三个仓库另存一份到共享缓存（.venv 路径改指缓存），供以后离线/克隆失败时复制；
//                 同级的 language-pack/（tree-sitter 语法包）一并另存。
// 共享缓存目录：<git-common-dir>/pipeline/cache/structure-tools（同一仓库的所有 worktree 共用，
// 不同仓库隔离）。$PIPELINE_STRUCTURE_CACHE 只给测试用；正常运行不设，也不读 ~/.cache / LOCALAPPDATA。
// git clone 失败时自动回退用它。语法包缓存在 <tools 目录>/language-pack（worktree 与共享缓存各一份），
// 由 venv 的 _pipeline_lp.pth 设 TREE_SITTER_LANGUAGE_PACK_CACHE_DIR；首次解析时联网下载。
// 联网点：git clone、pip install、tree-sitter-language-pack 首次解析下载语法包。
// 输出: JSON { target, cache, tools: [{name,url,dir,commit,reusedFrom?,venvPathsRewritten?,prepared?,dependencyFallback?}], errors }
// 退出码: 0 成功 / 1 有仓库失败 / 2 用法错误
const { spawnSync } = require('node:child_process');
const {
  existsSync, mkdirSync, cpSync, readdirSync, readFileSync, writeFileSync, statSync, lstatSync, rmSync, realpathSync,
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
  const real = (d) => { try { return realpathSync(d); } catch { return null; } };
  // 源路径可能以真实路径或符号链接路径（macOS 的 /var → /private/var）出现在文件里，两种都要换；
  // 目标统一写真实路径，避免重复改写时叠出 /private/private/…
  const froms = [...new Set([fromDir, real(fromDir)].filter(Boolean))].sort((a, b) => b.length - a.length);
  const to = real(dir) || dir;
  const rewriteFile = (f) => {
    let buf;
    try { buf = readFileSync(f); } catch { return; }
    if (buf.includes(0)) return; // 二进制跳过
    let s = buf.toString('utf8');
    const before = s;
    for (const v of froms) s = s.split(v).join(to);
    if (s === before) return;
    writeFileSync(f, s, 'utf8');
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

// venv 的 site-packages 目录（lib/pythonX.Y/site-packages 或 Windows 的 Lib/site-packages）
function sitePackages(venv) {
  if (process.platform === 'win32') {
    const s = join(venv, 'Lib', 'site-packages');
    return existsSync(s) ? s : null;
  }
  const libDir = join(venv, 'lib');
  if (!existsSync(libDir)) return null;
  for (const py of readdirSync(libDir)) {
    const s = join(libDir, py, 'site-packages');
    if (existsSync(s)) return s;
  }
  return null;
}

// 给 venv 装启动钩子：把 tree-sitter-language-pack 的语法包缓存指到工具目录旁边的 language-pack/。
// 用 .pth 的 import 行而不是 sitecustomize（系统自带的 sitecustomize 会抢先，-I 下也在）。
function writeLpHook(venv) {
  const site = sitePackages(venv);
  if (!site) return;
  writeFileSync(join(site, '_pipeline_lp.py'),
    'import os\nfrom pathlib import Path\n\n'
    + 'for _p in Path(__file__).resolve().parents:\n'
    + '    if _p.name == ".venv":\n'
    + '        os.environ.setdefault("TREE_SITTER_LANGUAGE_PACK_CACHE_DIR", str(_p.parent.parent / "language-pack"))\n'
    + '        break\n', 'utf8');
  writeFileSync(join(site, '_pipeline_lp.pth'), 'import _pipeline_lp\n', 'utf8');
}

// mutator 从同级 crapper 加载解析器。只有仍调用旧接口的版本需要约束依赖。
function needsDownload(dir, name) {
  const helper = name === 'dryer' ? join(dir, 'src/dryer/treesitter.py')
    : join(dir, '../crapper/src/crapper/languages/treesitter.py');
  if (!existsSync(helper)) return false;
  const imports = [...readFileSync(helper, 'utf8').matchAll(/from\s+tree_sitter_language_pack\s+import\s*(\([^)]*\)|[^\n]*)/gs)].map((x) => x[1]).join(' ');
  return /\bdownload\b/.test(imports);
}

function prepareTool(dir, name, offline, update, lpDir) {
  const venv = join(dir, '.venv');
  if (existsSync(venv) && lstatSync(venv).isSymbolicLink()) throw new Error('.venv 必须是实体目录');
  const win = process.platform === 'win32';
  const python = join(venv, win ? 'Scripts/python.exe' : 'bin/python');
  const run = (cmd, args) => {
    const r = spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', timeout: 120000,
      env: { ...process.env, PYTHONPATH: '', PYTHONHOME: '', PIP_DISABLE_PIP_VERSION_CHECK: '1',
        ...(lpDir ? { TREE_SITTER_LANGUAGE_PACK_CACHE_DIR: lpDir } : {}) } });
    if (r.status !== 0) throw new Error(r.error?.message || String(r.stderr || r.stdout || '退出码 ' + r.status).trim().split(/\r?\n/).slice(-2).join(' '));
  };
  const install = (requirement) => {
    const args = ['-I', '-m', 'pip', 'install', '--quiet', '-e', '.'];
    if (requirement) args.push(requirement);
    run(python, args);
  };
  const fresh = !existsSync(python);
  if (fresh && !offline) run(win ? 'python' : 'python3', ['-m', 'venv', venv]);
  if (existsSync(venv)) writeLpHook(venv);
  const legacy = needsDownload(dir, name);
  const api = 'from tree_sitter_language_pack import ' + (legacy ? 'download, get_parser' : 'get_parser');
  const grammarProbe = legacy
    ? 'from tree_sitter_language_pack import download, get_parser; download(["python"]); get_parser("python")'
    : 'from tree_sitter_language_pack import get_parser; get_parser("python")';
  const probe = () => {
    run(python, ['-I', '-c', api]);
    run(python, ['-I', '-c', grammarProbe]);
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
  const lpDir = join(target, 'language-pack');
  if (!existsSync(lpDir)) {
    const lpSrc = [source, cacheDir].filter(Boolean).map((d) => join(d, 'language-pack')).find((d) => existsSync(d));
    if (lpSrc) cpSync(lpSrc, lpDir, { recursive: true });
    else mkdirSync(lpDir, { recursive: true });
  }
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
        Object.assign(item, prepareTool(dir, repo.name, offline || !!source, update, lpDir));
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
    const lpDst = join(cacheDir, 'language-pack');
    if (existsSync(lpDst)) rmSync(lpDst, { recursive: true, force: true });
    cpSync(lpDir, lpDst, { recursive: true });
  }
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.errors.length ? 1 : 0);
}

module.exports = { rewriteVenv, needsDownload, REPOS, defaultCacheDir };

if (require.main === module) main();