import { readFileSync, readSync, existsSync } from "node:fs";
import { runsOk, runOutput, check } from "./commands.js";
import type { GradingTask, QuizQuestion, TestResult, TaskResult } from "./types.js";

const CONTAINER = "autograding-task3";
const EXPECTED_CONTENT = "Docker is awesome!";
const QUIZ_TOTAL = 50;
// 非交互答案来源之一：仓库根目录下的答案文件（逗号/空白分隔的 A-D）。
const QUIZ_ANSWERS_FILE = "quiz-answers.txt";

// 运行时读取 JSON 数据文件（比 `import ... with { type: "json" }` 兼容更多 Node 版本）。
const quiz: QuizQuestion[] = JSON.parse(
  readFileSync(new URL("./quiz.json", import.meta.url), "utf8")
);

// 阻塞式读取 stdin 的一行。候选人在交互终端逐行作答；
// 管道输入（含测试）同样一行一读。EOF/致命错误返回 null。
// POSIX 上访问 process.stdin.isTTY 会初始化 stdin 流，libuv 随之把 TTY fd 置为
// 非阻塞：暂时无输入时 readSync 抛 EAGAIN/EWOULDBLOCK（≠ EOF），系统调用被信号
// 打断则抛 EINTR——三者都必须重试等待，绝不能当成 stdin 关闭（issue #8）。
const stdinRetryWait = new Int32Array(new SharedArrayBuffer(4));

function readLineSync(): string | null {
  const fd = process.stdin.fd;
  const buf = Buffer.alloc(1);
  let line = "";
  for (;;) {
    let n = 0;
    try {
      n = readSync(fd, buf, 0, 1, null);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EAGAIN" || code === "EWOULDBLOCK" || code === "EINTR") {
        Atomics.wait(stdinRetryWait, 0, 0, 10);
        continue;
      }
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

// 从原始文本解析答案：按逗号/空白分隔，统一大写，只保留 A-D 字母。
function parseAnswerList(raw: string): string[] {
  return raw
    .split(/[\s,]+/)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => /^[A-D]$/.test(s));
}

// 收集非交互答案，来源优先级：
//   1. AUTOGRADING_ANSWERS 环境变量（CLI 的 --answers/-a 会写入它）
//   2. 仓库根目录 quiz-answers.txt
// 返回空数组表示未提供外部答案。
function loadExternalAnswers(): string[] {
  const env = process.env.AUTOGRADING_ANSWERS;
  if (env) {
    const parsed = parseAnswerList(env);
    if (parsed.length > 0) return parsed;
  }
  if (existsSync(QUIZ_ANSWERS_FILE)) {
    try {
      return parseAnswerList(readFileSync(QUIZ_ANSWERS_FILE, "utf8"));
    } catch {
      return [];
    }
  }
  return [];
}

// 逐个出题判分。Q1-5 各 4 分、Q6-15 各 3 分（共 50 分）。
// 答案来源：--answers/AUTOGRADING_ANSWERS/quiz-answers.txt > 交互式 stdin。
// 非交互且无外部答案 → 整份 quiz 记 0 分，不打印题目、不阻塞（CI 安全）。
function runQuiz(add: (name: string, passed: boolean, points: number) => void): void {
  const count = quiz.length;
  const base = Math.floor(QUIZ_TOTAL / count);
  const remainder = QUIZ_TOTAL % count;
  const autoAnswers = loadExternalAnswers();
  const interactive = process.stdin.isTTY === true;

  if (!interactive && autoAnswers.length === 0) {
    process.stdout.write(
      "task3: quiz answers not provided " +
        "(missed --answers/AUTOGRADING_ANSWERS/quiz-answers.txt); scoring 0 for the quiz.\n"
    );
    for (let i = 0; i < count; i++) {
      add(`Quiz Question ${i + 1}`, false, i < remainder ? base + 1 : base);
    }
    return;
  }

  for (let i = 0; i < count; i++) {
    const q = quiz[i];
    const points = i < remainder ? base + 1 : base;
    // 交互式才打印题目；外部答案模式下静默判分。
    if (interactive) {
      process.stdout.write(`\nQuestion ${i + 1}/${count}: ${q.question}\n`);
      for (const letter of Object.keys(q.options).sort()) {
        process.stdout.write(`  ${letter}. ${q.options[letter]}\n`);
      }
    }

    let answer: string | null = autoAnswers[i] ?? null;
    if (answer === null && interactive) {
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