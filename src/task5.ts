import { runOutput, check } from "./commands.js";
import type { GradingTask, TestResult, TaskResult } from "./types.js";

const BRANCH = "task5-git";
const GREET = "task5/greet.sh";
const EXPECTED_OUTPUT = "Hello, 博远!";

// 分支创建：存在 task5-git 分支。
function branchExists(): boolean {
  return (runOutput(`git branch --list ${BRANCH}`) ?? "").includes(BRANCH);
}

// 提交：task5-git 分支上存在一个提交，其 subject 含 `task5` 且改动触及 task5/greet.sh。
// 注意：不用 `main..task5-git > 0` —— 合回 main 后分支不再 ahead（rev-list 为 0），
// 会误判。改为扫描分支自身历史，匹配"subject 含 task5 且改动触及 greet.sh"的提交，
// 与"修复经合并落到 main 生效"的语义自洽，且 post-merge 仍可判。
function commitOk(): boolean {
  const log = runOutput(`git log --format=%H%x09%s ${BRANCH}`);
  if (!log) return false;
  for (const line of log.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const hash = line.slice(0, tab);
    const subject = line.slice(tab + 1);
    if (!subject.includes("task5")) continue;
    const files = runOutput(`git show --format= --name-only ${hash}`) ?? "";
    if (files.includes(GREET)) return true;
  }
  return false;
}

// 合并/验证：在 main 上跑 greet.sh，输出严格等于预期串（修复已合回 main 生效）。
function mergedVerified(): boolean {
  return (runOutput(`bash ${GREET}`) ?? "") === EXPECTED_OUTPUT;
}

export const task5: GradingTask = {
  id: "task5",
  maxScore: 100,
  run(): TaskResult {
    const results: TestResult[] = [
      check("Branch Creation", branchExists(), 30),
      check("Commit", commitOk(), 30),
      check("Merge / Verify", mergedVerified(), 40),
    ];
    const score = results.reduce((sum, r) => sum + r.points, 0);
    return { score, max_score: this.maxScore, test_results: results };
  },
};