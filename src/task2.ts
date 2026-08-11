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

// Compose 拉起验证：up 成功 + 容器 running + curl 命中 nginx 默认页 + down 清理，全过才给分。
function composeUpVerifiesNginx(): boolean {
  const upOk = runsOk(`docker compose -f ${COMPOSE_FILE} up -d`);
  const running = upOk && /(up|running)/i.test(runOutput(`docker compose -f ${COMPOSE_FILE} ps`) ?? "");
  const curlHit =
    running && (runOutput(`curl -s ${NGINX_URL}`) ?? "").includes(NGINX_EXPECT);
  const cleaned = runsOk(`docker compose -f ${COMPOSE_FILE} down`);
  return upOk && running && curlHit && cleaned;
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
      check("Compose Up Nginx Check", composeUpVerifiesNginx(), 25),
    ];
    const score = results.reduce((sum, r) => sum + r.points, 0);
    return { score, max_score: this.maxScore, test_results: results };
  },
};