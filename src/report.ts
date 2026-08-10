import { writeFileSync, readFileSync } from "node:fs";
import type { Report } from "./types.js";
import { encrypt, decrypt, type EncryptedPayload } from "./crypto.js";

export const DEFAULT_REPORT_PATH = "autograding_report.json";

export function encryptReport(report: Report): string {
  return JSON.stringify(encrypt(JSON.stringify(report)));
}

export function writeReport(report: Report, path = DEFAULT_REPORT_PATH): void {
  writeFileSync(path, encryptReport(report), "utf8");
}

export function readReport(path = DEFAULT_REPORT_PATH): Report {
  const raw = readFileSync(path, "utf8");
  return JSON.parse(decrypt(JSON.parse(raw) as EncryptedPayload));
}

export function formatAsMarkdown(report: Report): string {
  const lines: string[] = [];
  lines.push(`# Autograding Report`);
  lines.push("");
  lines.push(`- **Author:** ${report.author || "unknown"}`);
  lines.push(`- **Timestamp:** ${report.timestamp}`);
  lines.push(`- **Total Score:** ${report.total_score}`);
  lines.push("");
  lines.push(`| Task | Score | Max |`);
  lines.push(`| --- | --- | --- |`);
  for (const [id, result] of Object.entries(report.tasks)) {
    lines.push(`| ${id} | ${result.score} | ${result.max_score} |`);
  }
  lines.push("");
  for (const [id, result] of Object.entries(report.tasks)) {
    lines.push(`## ${id} (${result.score}/${result.max_score})`);
    lines.push("");
    lines.push(`| Check | Passed | Points |`);
    lines.push(`| --- | --- | --- |`);
    for (const test of result.test_results) {
      lines.push(
        `| ${test.name} | ${test.passed ? "✅" : "❌"} | ${test.points} |`
      );
    }
    lines.push("");
  }
  return lines.join("\n");
}