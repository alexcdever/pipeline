#!/usr/bin/env node
// migrate —— v1 用户级数据目录 → v2 仓库公共 git 目录的显式迁移（MIGRATION.md「v2.0 存储迁移」）。
// 用法: node tools/migrate.js --repo-root <主工作树> [--from <旧数据根>] [--apply]
// 只复制确认归属本仓库的 runs/ reports/ issues/ issues.json baseline.json；不覆盖已有、不删旧文件；回执与缓存不迁移。
// 退出码: 0 成功（含演练）/ 1 找不到旧桶或出错 / 2 用法错误
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const paths = require('./paths');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : def;
}
function legacyRoot() {
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'pipeline');
  }
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'pipeline');
  const state = process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state');
  return path.join(state, 'pipeline');
}
function legacyBucket(root) {
  const common = paths.gitCommonDir(root);
  let p = fs.realpathSync(path.dirname(common));
  if (process.platform === 'win32') p = p.toLowerCase();
  return crypto.createHash('sha256').update(p).digest('hex').slice(0, 16);
}
function collect(dir, rel, out) {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isFile()) out.push({ rel: path.join(rel, name), full, bytes: st.size });
  }
}

function main() {
  const argv = process.argv.slice(2);
  const allowed = new Set(['--repo-root', '--from', '--apply']);
  for (let i = 0; i < argv.length; i++) {
    if (!allowed.has(argv[i])) { console.error('识别不了的参数：' + argv[i]); process.exit(2); }
    if (argv[i] !== '--apply') i++;
  }
  const repoRoot = arg('repo-root');
  if (!repoRoot) { console.error('usage: node tools/migrate.js --repo-root <主工作树> [--from <旧数据根>] [--apply]'); process.exit(2); }
  const apply = argv.includes('--apply');
  let root;
  try { root = fs.realpathSync(repoRoot); } catch { console.error('--repo-root 不存在或不可读'); process.exit(2); }
  let dest;
  try { dest = paths.projectDir(root); } catch (e) { console.error('不是 git 仓库：' + root); process.exit(2); }
  const fromRoot = arg('from') ? path.resolve(arg('from')) : legacyRoot();
  const src = path.join(fromRoot, 'projects', legacyBucket(root));
  if (!fs.existsSync(src)) {
    console.log(JSON.stringify({ ok: false, reason: '旧数据桶不存在', from: fromRoot, bucket: legacyBucket(root), source: src }, null, 2));
    process.exit(1);
  }
  const files = [];
  for (const sub of ['runs', 'reports', 'issues']) collect(path.join(src, sub), sub, files);
  for (const f of ['issues.json', 'baseline.json']) {
    const full = path.join(src, f);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) files.push({ rel: f, full, bytes: fs.statSync(full).size });
  }
  const result = { ok: true, apply, from: fromRoot, source: src, dest, planned: files.length, copied: [], skipped: [] };
  for (const f of files) {
    const target = path.join(dest, f.rel);
    if (fs.existsSync(target)) { result.skipped.push({ rel: f.rel, reason: '目标已存在' }); continue; }
    if (apply) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(f.full, target);
      result.copied.push({ rel: f.rel, bytes: f.bytes });
    } else {
      result.copied.push({ rel: f.rel, bytes: f.bytes, dryRun: true });
    }
  }
  console.log(JSON.stringify(result, null, 2));
}

main();
