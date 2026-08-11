import { commandExists, runsOk, runOutput, check } from "./commands.js";
import type { GradingTask, TestResult, TaskResult } from "./types.js";

const COMPOSE_FILE = "task2/compose.yml";
const NGINX_URL = "http://localhost:8080";
const NGINX_EXPECT = "Welcome to nginx!";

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

// Docker Compose 已安装：v2 插件（docker compose）或 v1 独立（docker-compose）任一存在。
function composeInstalled(): boolean {
  return runsOk("docker compose version") || runsOk("docker-compose --version");
}

// Compose 验证：候选人已手动 `up` 拉起 nginx，grader 只做只读验证——
// `docker compose ps` 确认容器 running + `curl` 命中 nginx 默认页。grader 不调 up/down（ADR-0002）。
function nginxServiceReachable(): boolean {
  const running = /(up|running)/i.test(runOutput(`docker compose -f ${COMPOSE_FILE} ps`) ?? "");
  const curlHit =
    running && (runOutput(`curl -s ${NGINX_URL}`) ?? "").includes(NGINX_EXPECT);
  return running && curlHit;
}

export const task2: GradingTask = {
  id: "task2",
  maxScore: 100,
  run(): TaskResult {
    const results: TestResult[] = [
      check("Docker Installed Check", commandExists("docker"), 15),
      check("Docker Service Running Check", runsOk("docker info"), 15),
      check("User Permissions Check", userPermissionsOk(), 15),
      check(
        "Container Execution Check",
        (runOutput("docker run hello-world") ?? "").includes("Hello from Docker!"),
        15
      ),
      check("Docker Compose Installed Check", composeInstalled(), 15),
      check("Nginx Service Reachable Check", nginxServiceReachable(), 25),
    ];
    const score = results.reduce((sum, r) => sum + r.points, 0);
    return { score, max_score: this.maxScore, test_results: results };
  },
};