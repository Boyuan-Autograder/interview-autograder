import type { GradingTask } from "./types.js";
import { task1 } from "./task1.js";
import { task2 } from "./task2.js";
import { task3 } from "./task3.js";
import { task4 } from "./task4.js";
import { task5 } from "./task5.js";

// 任务注册表：所有 task 在此登记。新增 task 只需在这里追加一个条目，
// grade 主逻辑（grader.ts / cli.ts）无需改动。
export const tasks: GradingTask[] = [task1, task2, task3, task4, task5];