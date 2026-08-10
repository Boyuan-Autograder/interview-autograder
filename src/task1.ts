import { commandExists, check } from "./commands.js";
import type { GradingTask, TestResult, TaskResult } from "./types.js";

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