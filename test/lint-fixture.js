// lint.js 的测试夹具：系统临时目录里建一个能过 lint 的仓库，测试再按需要把它弄坏。
// 文件名不带 .test，所以 node --test "test/*.test.js" 不会把它当测试文件跑。
//
// 为什么要这个夹具：lint 会往 PIPELINE_DATA_ROOT 指的目录里写记录，仓库本身也必须是
// 真的 git 仓库（要算分支名与 changedLines）。夹具自带 .pipeline/ 四文件与 SKILL.md，
// 测试只负责在它上面做「删一个文件」「去掉一行」「加一个范围外文件」这类动作。
const fs = require('node:fs');
const path = require('node:path');
const { git } = require('./helpers');

const fixtures = path.join(__dirname, 'fixtures');
const solutionBranch = 'fixture-task';
const signOff = ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false'];

function commit(repo, message) {
  git([...signOff, 'commit', '-m', message], repo);
}

// 在分支上写一个文件并提交。
function commitFile(repo, relPath, content, message) {
  const file = path.join(repo, relPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  git(['add', relPath], repo);
  commit(repo, message);
}

// 建一个能过 lint 的仓库：主分支一次提交，再从它切出任务分支。
function makeLintRepo(dir) {
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  git(['init', '-b', 'main'], repo);
  fs.cpSync(path.join(fixtures, 'dot-pipeline'), path.join(repo, '.pipeline'), { recursive: true });
  fs.copyFileSync(path.join(fixtures, 'skill', 'SKILL.md'), path.join(repo, 'SKILL.md'));
  commitFile(repo, 'tools/hello.js', "module.exports = () => 'hello';\n", '第一次提交：范围里的工具');
  git(['checkout', '-b', solutionBranch], repo);
  // 分支上再提交一行：changedLines 才不是 0，规模档判得出来。
  commitFile(repo, 'tools/greet.js', "module.exports = () => 'hi';\n", '任务分支：范围里的第二个工具');
  return { repo, branch: solutionBranch };
}

function pipelineFile(repo, name) {
  return path.join(repo, '.pipeline', name);
}

module.exports = { makeLintRepo, commitFile, pipelineFile };
