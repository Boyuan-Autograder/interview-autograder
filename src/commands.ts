import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
import { execSync } from "node:child_process";
import type { TestResult } from "./types.js";

// 跨平台检查命令是否存在于 PATH 中（不依赖 POSIX `command -v`）。
export function commandExists(cmd: string): boolean {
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

// 运行一条 shell 命令，返回是否以 0 退出。捕获输出，不打印到终端。
export function runsOk(command: string): boolean {
  try {
    execSync(command, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return true;
  } catch {
    return false;
  }
}

// 运行一条 shell 命令，返回去除首尾空白的 stdout；失败返回 null。
export function runOutput(command: string): string | null {
  try {
    return execSync(command, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

// 构造单条检查结果：通过拿满分，否则 0 分。
export function check(name: string, passed: boolean, points: number): TestResult {
  return { name, passed, points: passed ? points : 0 };
}