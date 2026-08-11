import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { commandExists, runOutput, check } from "./commands.js";
import { parseVersion, versionGte, type Version } from "./version.js";
import type { GradingTask, TestResult, TaskResult } from "./types.js";

// OS/WSL 环境：原生 Linux/macOS 或 WSL2 满分 30；WSL1 半分 15；其他平台 0。
function osCheck(): TestResult {
  const platform = process.platform;
  if (platform !== "linux" && platform !== "darwin") {
    return check("Environment Check", false, 0);
  }
  // macOS：非 WSL，满分。
  if (platform === "darwin") return check("Environment Check", true, 30);
  // Linux：读 /proc/version 判断是否 WSL。
  let points = 30;
  try {
    const proc = readFileSync("/proc/version", "utf8");
    if (/Microsoft|WSL|microsoft/i.test(proc)) {
      // 区分 WSL1 vs WSL2：WSL2 内核版本号含 microsoft-standard-WSL2。
      const release = runOutput("uname -r") ?? "";
      if (!/WSL2|microsoft-standard/i.test(release)) points = 15; // WSL1
    }
  } catch {
    // 读不到 /proc/version 视为非 WSL，按原生 Linux 满分处理。
  }
  return check("Environment Check", true, points);
}

// 已安装且版本达标才给分：解析 --version 输出并做语义化比较。
function versionCheck(name: string, cmd: string, args: string, minimum: Version, points: number): TestResult {
  const output = runOutput(`${cmd} ${args}`);
  const version = output === null ? null : parseVersion(output);
  return check(name, commandExists(cmd) && versionGte(version, minimum), points);
}

// SSH 本地配置：公钥文件存在 + ssh-add 已加载 + 指纹可解析，三项全过才给分。
function sshCheck(): TestResult {
  const sshDir = join(homedir(), ".ssh");
  let pubKey: string | null = null;
  try {
    const file = readdirSync(sshDir).find((f) => f.startsWith("id_") && f.endsWith(".pub"));
    pubKey = file ? join(sshDir, file) : null;
  } catch {
    pubKey = null;
  }
  if (!pubKey) return check("SSH Configuration Check", false, 20);

  const agentOut = runOutput("ssh-add -l") ?? "";
  const agentLoaded = agentOut.length > 0 && !/no identities/i.test(agentOut);
  const keygenOk = runOutput(`ssh-keygen -l -f "${pubKey}"`) !== null;
  return check("SSH Configuration Check", agentLoaded && keygenOk, 20);
}

export const task1: GradingTask = {
  id: "task1",
  maxScore: 100,
  run(): TaskResult {
    const results: TestResult[] = [
      osCheck(),
      versionCheck("Git Check", "git", "--version", [2, 30, 0], 15),
      versionCheck("Python3 Check", "python3", "--version", [3, 10, 0], 15),
      versionCheck("Node.js Check", "node", "--version", [20, 0, 0], 20),
      sshCheck(),
    ];
    const score = results.reduce((sum, r) => sum + r.points, 0);
    return { score, max_score: this.maxScore, test_results: results };
  },
};