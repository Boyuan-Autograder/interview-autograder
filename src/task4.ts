import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { runsOk, check } from "./commands.js";
import { listZipFiles } from "./zip.js";
import type { GradingTask, TestResult, TaskResult } from "./types.js";

const TASK4_DIR = "task4";
const INPUT_DIR = "input_images";
const OUTPUT_DIR = "output_images";
const ZIP_FILE = "processed_images.zip";

// 每个输入 jpg 对应一个同名 .png 输出，zip 须包含全部这些文件。
function expectedOutputFiles(inputDir: string): string[] {
  try {
    return readdirSync(inputDir)
      .filter((f) => f.toLowerCase().endsWith(".jpg"))
      .map((f) => `${basename(f, extname(f))}.png`);
  } catch {
    return [];
  }
}

function zipContainsExpected(zipPath: string, inputDir: string): boolean {
  try {
    const found = new Set(
      listZipFiles(readFileSync(zipPath)).filter((f) => !f.endsWith("/"))
    );
    const expected = expectedOutputFiles(inputDir);
    return expected.length > 0 && expected.every((f) => found.has(f)) && found.size === expected.length;
  } catch {
    return false;
  }
}

export const task4: GradingTask = {
  id: "task4",
  maxScore: 100,
  run(): TaskResult {
    const cwd = process.cwd();
    const base = join(cwd, TASK4_DIR);
    const makefile = join(base, "Makefile");
    const inputDir = join(base, INPUT_DIR);
    const outputDir = join(base, OUTPUT_DIR);
    const zipFile = join(base, ZIP_FILE);

    const results: TestResult[] = [];
    if (!existsSync(makefile)) {
      // 没有 Makefile：三项检查全部判失败，仍产出完整报告。
      results.push(check("make_all_creates_zip", false, 30));
      results.push(check("zip_contains_all_files", false, 40));
      results.push(check("make_clean_works", false, 30));
      return { score: 0, max_score: this.maxScore, test_results: results };
    }

    runsOk(`make -C ${TASK4_DIR} clean`); // 先清空，保证从干净状态开始
    runsOk(`make -C ${TASK4_DIR}`);

    const zipCreated = existsSync(zipFile);
    results.push(check("make_all_creates_zip", zipCreated, 30));
    results.push(check("zip_contains_all_files", zipCreated && zipContainsExpected(zipFile, inputDir), 40));

    runsOk(`make -C ${TASK4_DIR} clean`);
    const cleanOk = !existsSync(outputDir) && !existsSync(zipFile);
    results.push(check("make_clean_works", cleanOk, 30));

    const score = results.reduce((sum, r) => sum + r.points, 0);
    return { score, max_score: this.maxScore, test_results: results };
  },
};