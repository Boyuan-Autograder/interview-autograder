#!/usr/bin/env node
import { argv, stdout } from "node:process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tasks } from "./tasks.js";
import { runAllTasks } from "./grader.js";
import { writeReport, readReport, formatAsMarkdown } from "./report.js";

function usage(): void {
  stdout.write(
    [
      "Usage:",
      "  autograding grade [--answers A,B,C,...]   Run all tasks and write autograding_report.json",
      "  autograding decrypt <path>                Decrypt a report and print Markdown",
      "",
      "  --answers / -a: quiz answers as a comma-separated list of A-D (AUTOGRADING_ANSWERS env",
      "                  or a quiz-answers.txt file in the repo root also work; see README).",
      "",
    ].join("\n")
  );
}

// 解析 grade 的可选参数，返回 --answers/-a 的值（无则 undefined）。
function parseGradeArgs(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--answers" || a === "-a") return args[i + 1];
    if (a.startsWith("--answers=")) return a.slice("--answers=".length);
  }
  return undefined;
}

function cmdGrade(answers?: string): void {
  // 通过环境变量把答案传给 task3 的 quiz 判分（task3 也会读 AUTOGRADING_ANSWERS）。
  if (answers) process.env.AUTOGRADING_ANSWERS = answers;
  const report = runAllTasks(tasks);
  writeReport(report);
  stdout.write(`Report written to autograding_report.json (total: ${report.total_score})\n`);
  stdout.write(`Run 'autograding decrypt autograding_report.json' to view.\n`);
}

function cmdDecrypt(path: string): void {
  const report = readReport(path);
  stdout.write(formatAsMarkdown(report));
  stdout.write("\n");
}

export function main(args: string[]): number {
  const command = args[0];
  if (command === "grade") {
    cmdGrade(parseGradeArgs(args.slice(1)));
    return 0;
  }
  if (command === "decrypt") {
    const path = args[1];
    if (!path) {
      stdout.write("Error: decrypt requires a report file path.\n");
      usage();
      return 1;
    }
    cmdDecrypt(path);
    return 0;
  }
  usage();
  return 1;
}

// 主模块判断：不能用 import.meta.url vs pathToFileURL(process.argv[1])，
// 因为通过 node_modules/.bin 的 symlink 调用时 argv[1] 是 symlink 路径，
// 与 import.meta.url（真实文件）不一致，导致 main 永不执行、静默无输出。
// 两边都解析到真实路径再比较。
if (realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(argv.slice(2));
}