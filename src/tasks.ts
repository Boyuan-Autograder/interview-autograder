import type { GradingTask } from "./types.js";
import { task1 } from "./task1.js";

// 任务注册表：所有 task 在此登记。新增 task 只需在这里追加一个条目，
// grade 主逻辑（grader.ts / cli.ts）无需改动。
export const tasks: GradingTask[] = [task1];