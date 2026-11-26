// 验收标准 10：这个脚本只写文件、只打链接，一次网络都不发。
// 扫描比行为测试更硬：行为测试只能证明「这次没发」，扫描证明「根本没有发的路径」。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'tools', 'issue.js'), 'utf8');

const NETWORK_MODULES = ['node:https', 'node:http', 'node:net', 'node:tls', 'node:dns', 'https', 'http'];
const NETWORK_CALLS = ['fetch(', 'XMLHttpRequest', 'WebSocket', 'undici', 'axios', 'node-fetch'];

function networkSmellsIn(source) {
  const smells = [];
  for (const name of NETWORK_MODULES) {
    if (new RegExp("require\\(\\s*['\"]" + name + "['\"]\\s*\\)").test(source)) smells.push('require(' + name + ')');
  }
  for (const call of NETWORK_CALLS) {
    if (source.includes(call)) smells.push(call);
  }
  return smells;
}

function spawnTargetsIn(source) {
  return [...source.matchAll(/spawnSync\(\s*'([^']+)'/g)].map((m) => m[1]);
}

test('脚本不 require 任何网络模块，也没有 fetch 之类的调用', () => {
  assert.deepStrictEqual(networkSmellsIn(SOURCE), [], 'issue.js 里有网络调用');
});

test('脚本只 spawn 一个程序：git（只读远端地址）', () => {
  const targets = spawnTargetsIn(SOURCE);
  assert.ok(targets.length > 0, '连 git 都没 spawn，扫描可能失效了');
  assert.deepStrictEqual([...new Set(targets)], ['git'], '还 spawn 了别的程序：' + targets.join(', '));
  assert.strictEqual(/\bgh\b|\bcurl\b/.test(SOURCE), false, '源码里出现了 gh 或 curl');
});

// 反方向：扫描器本身得能抓到违规，否则上面两条绿得没有意义。
test('扫描器能抓到违规源码：这条不是摆设', () => {
  const dirty = "const https = require('node:https');\nhttps.get(url);\nconst r = fetch('https://x');\nspawnSync('gh', ['issue']);\n";
  assert.deepStrictEqual(networkSmellsIn(dirty), ['require(node:https)', 'fetch(']);
  assert.deepStrictEqual(spawnTargetsIn(dirty), ['gh']);
});
