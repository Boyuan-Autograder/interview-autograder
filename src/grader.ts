import { execSync } from "node:child_process";
import type { GradingTask, Report, TaskResult } from "./types.js";

export function getGitUserName(): string {
  try {
    const name = execSync("git config --get user.name", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return name || "unknown";
  } catch {
    return "unknown";
  }
}

export function runAllTasks(taskList: GradingTask[]): Report {
  const tasksSnapshot: Record<string, TaskResult> = {};
  let totalScore = 0;

  for (const task of taskList) {
    const result = task.run();
    tasksSnapshot[task.id] = result;
    totalScore += result.score;
  }

  return {
    author: getGitUserName(),
    timestamp: new Date().toISOString(),
    tasks: tasksSnapshot,
    total_score: totalScore,
  };
}