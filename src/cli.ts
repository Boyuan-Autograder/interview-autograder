#!/usr/bin/env node
import { argv, stdout } from "node:process";
import { pathToFileURL } from "node:url";
import { tasks } from "./tasks.js";
import { runAllTasks } from "./grader.js";
import { writeReport, readReport, formatAsMarkdown } from "./report.js";

function usage(): void {
  stdout.write(
    [
      "Usage:",
      "  autograding grade                 Run all tasks and write autograding_report.json",
      "  autograding decrypt <path>        Decrypt a report and print Markdown",
      "",
    ].join("\n")
  );
}

function cmdGrade(): void {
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
    cmdGrade();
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

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(argv.slice(2));
}