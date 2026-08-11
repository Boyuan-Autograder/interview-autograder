import { readFileSync, readSync } from "node:fs";
import { runsOk, runOutput, check } from "./commands.js";
import type { GradingTask, QuizQuestion, TestResult, TaskResult } from "./types.js";

const CONTAINER = "autograding-task3";
const EXPECTED_CONTENT = "Docker is awesome!";
const QUIZ_TOTAL = 50;

// 运行时读取 JSON 数据文件（比 `import ... with { type: "json" }` 兼容更多 Node 版本）。
const quiz: QuizQuestion[] = JSON.parse(
  readFileSync(new URL("./quiz.json", import.meta.url), "utf8")
);

// 阻塞式读取 stdin 的一行。候选人在交互终端逐行作答；
// 管道输入（含测试）同样一行一读。EOF/失败返回 null。
function readLineSync(): string | null {
  const fd = process.stdin.fd;
  const buf = Buffer.alloc(1);
  let line = "";
  for (;;) {
    let n = 0;
    try {
      n = readSync(fd, buf, 0, 1, null);
    } catch {
      return null;
    }
    if (n === 0) return null; // EOF
    const ch = buf.toString("utf8");
    if (ch === "\n") return line;
    if (ch !== "\r") line += ch;
  }
}

// 容器必须存在且处于运行态；exited 则尝试重新启动。否则文件操作全部判失败。
function containerReady(): boolean {
  const status = runOutput(`docker inspect -f '{{.State.Status}}' ${CONTAINER}`);
  if (status === "running") return true;
  if (status === "exited") return runsOk(`docker start ${CONTAINER}`);
  return false;
}

// 逐个出题，从 stdin 读答案并判定。Q1-5 各 4 分、Q6-15 各 3 分（共 50 分）。
function runQuiz(add: (name: string, passed: boolean, points: number) => void): void {
  const count = quiz.length;
  const base = Math.floor(QUIZ_TOTAL / count);
  const remainder = QUIZ_TOTAL % count;

  for (let i = 0; i < count; i++) {
    const q = quiz[i];
    process.stdout.write(`\nQuestion ${i + 1}/${count}: ${q.question}\n`);
    for (const letter of Object.keys(q.options).sort()) {
      process.stdout.write(`  ${letter}. ${q.options[letter]}\n`);
    }
    const points = i < remainder ? base + 1 : base;

    let answer: string | null = null;
    while (answer === null) {
      process.stdout.write("Your choice (A/B/C/D): ");
      answer = readLineSync();
      if (answer === null) break; // stdin 关闭，剩余题按未作答处理
      answer = answer.trim().toUpperCase();
      if (!(answer in q.options)) {
        process.stdout.write("Invalid input. Please enter A, B, C, or D.\n");
        answer = null;
      }
    }
    add(`Quiz Question ${i + 1}`, answer === q.answer, points);
  }
}

export const task3: GradingTask = {
  id: "task3",
  maxScore: 100,
  run(): TaskResult {
    const results: TestResult[] = [];
    const add = (name: string, passed: boolean, points: number): void => {
      results.push(check(name, passed, points));
    };

    const ready = containerReady();
    add("Directory Creation", ready && runsOk(`docker exec ${CONTAINER} test -d /challenge`), 10);
    add("File Creation", ready && runsOk(`docker exec ${CONTAINER} test -f /challenge/data.txt`), 10);
    add(
      "File Content",
      ready && runOutput(`docker exec ${CONTAINER} cat /challenge/data.txt`) === EXPECTED_CONTENT,
      10
    );
    add(
      "Directory Copy",
      ready && runOutput(`docker exec ${CONTAINER} cat /opt/challenge/data.txt`) === EXPECTED_CONTENT,
      10
    );
    // tar 打包：/challenge.tar 存在 且 tar -tf 内容含 data.txt（或 challenge/data.txt）。
    const tarList = ready ? runOutput(`docker exec ${CONTAINER} tar -tf /challenge.tar`) ?? "" : "";
    add(
      "Tar Packaging",
      ready && runsOk(`docker exec ${CONTAINER} test -f /challenge.tar`)
        && (tarList.includes("data.txt") || tarList.includes("challenge/data.txt")),
      10
    );

    runQuiz(add);

    const score = results.reduce((sum, r) => sum + r.points, 0);
    return { score, max_score: this.maxScore, test_results: results };
  },
};