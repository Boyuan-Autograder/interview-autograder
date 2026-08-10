import { commandExists, runsOk, runOutput, check } from "./commands.js";
import type { GradingTask, TestResult, TaskResult } from "./types.js";

// macOS 不采用 docker 用户组，权限检查直接跳过并判通过。
function userPermissionsOk(): boolean {
  if (process.platform === "darwin") return true;
  if (process.platform === "linux") {
    const groups = runOutput("groups");
    return groups !== null && groups.split(/\s+/).includes("docker");
  }
  // 其他平台（如 Windows）：能不带 sudo 跑 docker ps 即视为权限正确。
  return runsOk("docker ps");
}

export const task2: GradingTask = {
  id: "task2",
  maxScore: 100,
  run(): TaskResult {
    const results: TestResult[] = [
      check("Docker Installed Check", commandExists("docker"), 25),
      check("Docker Service Running Check", runsOk("docker info"), 25),
      check("User Permissions Check", userPermissionsOk(), 25),
      check(
        "Container Execution Check",
        (runOutput("docker run hello-world") ?? "").includes("Hello from Docker!"),
        25
      ),
    ];
    const score = results.reduce((sum, r) => sum + r.points, 0);
    return { score, max_score: this.maxScore, test_results: results };
  },
};