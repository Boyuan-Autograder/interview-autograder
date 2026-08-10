import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
import type { GradingTask, TestResult, TaskResult } from "./types.js";

// 跨平台检查命令是否存在于 PATH 中（不依赖 POSIX `command -v`）。
function commandExists(cmd: string): boolean {
  const pathDirs = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  const candidates =
    process.platform === "win32"
      ? [cmd, `${cmd}.exe`, `${cmd}.cmd`, `${cmd}.bat`]
      : [cmd];
  for (const dir of pathDirs) {
    for (const name of candidates) {
      try {
        accessSync(join(dir, name), constants.X_OK);
        return true;
      } catch {
        // keep searching
      }
    }
  }
  return false;
}

function check(name: string, passed: boolean, points: number): TestResult {
  return { name, passed, points: passed ? points : 0 };
}

export const task1: GradingTask = {
  id: "task1",
  maxScore: 100,
  run(): TaskResult {
    const results: TestResult[] = [
      check(
        "Environment Check",
        process.platform === "linux" || process.platform === "darwin",
        50
      ),
      check("Git Check", commandExists("git"), 25),
      check("Python3 Check", commandExists("python3"), 25),
    ];
    const score = results.reduce((sum, r) => sum + r.points, 0);
    return { score, max_score: this.maxScore, test_results: results };
  },
};