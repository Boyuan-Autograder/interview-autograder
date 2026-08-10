import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  existsSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join, delimiter, dirname } from "node:path";
import { main } from "../dist/cli.js";
import { readReport, formatAsMarkdown } from "../dist/report.js";
import { decrypt } from "../dist/crypto.js";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const CLI_PATH = join(TEST_DIR, "..", "dist", "cli.js");

// 15 道 quiz 的正确选项（与 src/quiz.json 一致）。
const QUIZ_CORRECT = ["B", "D", "B", "B", "C", "C", "B", "C", "B", "D", "C", "D", "C", "B", "C"];
const ALL_A = "A\n".repeat(15);

// 假 docker：通过环境变量开关控制各项检查的 pass/fail，避免依赖真实 Docker。
const DOCKER_JS = `
const a = process.argv.slice(2);
const e = process.env;
const ok = (v, d = true) => v === undefined ? d : v === "true";
if (a[0] === "info") process.exit(ok(e.FAKE_DOCKER_INFO_OK) ? 0 : 1);
if (a[0] === "ps") process.exit(ok(e.FAKE_DOCKER_PS_OK) ? 0 : 1);
if (a[0] === "start") process.exit(0);
if (a[0] === "run" && a[1] === "hello-world") {
  if (ok(e.FAKE_DOCKER_HELLO_OK)) { console.log("Hello from Docker!"); process.exit(0); }
  console.log("unexpected output"); process.exit(0);
}
if (a[0] === "inspect") {
  const st = e.FAKE_DOCKER_CONTAINER ?? "running";
  if (st === "missing") process.exit(1);
  console.log(st); process.exit(0);
}
if (a[0] === "exec") {
  if (ok(e.FAKE_DOCKER_EXEC_OK)) {
    if (a[2] === "cat") console.log("Docker is awesome!");
    process.exit(0);
  }
  if (a[2] === "cat") console.log("wrong content");
  process.exit(1);
}
process.exit(0);
`;

// 假 make：模拟候选人的 Makefile 流水线（建 output_images + zip、clean 清理）。
const MAKE_JS = `
const fs = require("fs");
const path = require("path");
const args = process.argv.slice(2);
const e = process.env;
const cwd = process.cwd();
const zip = path.join(cwd, "processed_images.zip");
const out = path.join(cwd, "output_images");
const ok = (v, d = true) => v === undefined ? d : v === "true";
if (args[0] === "clean") {
  const cleanOk = ok(e.FAKE_MAKE_CLEAN_OK);
  if (cleanOk) {
    if (fs.existsSync(zip)) fs.unlinkSync(zip);
    if (fs.existsSync(out)) fs.rmSync(out, { recursive: true, force: true });
  }
  process.exit(cleanOk ? 0 : 1);
}
if (!ok(e.FAKE_MAKE_PIPELINE_OK)) process.exit(0);
const inputDir = path.join(cwd, "input_images");
const jpgs = fs.existsSync(inputDir)
  ? fs.readdirSync(inputDir).filter((f) => f.toLowerCase().endsWith(".jpg"))
  : [];
const names = e.FAKE_MAKE_ZIP_NAMES
  ? e.FAKE_MAKE_ZIP_NAMES.split(",")
  : jpgs.map((j) => path.basename(j, path.extname(j)) + ".png");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(zip, makeZip(names.map((n) => ({ name: n, data: Buffer.from("x") }))));
process.exit(0);

function makeZip(entries) {
  const t = [];
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = t[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const local = [];
  const central = [];
  let offset = 0;
  for (const en of entries) {
    const nb = Buffer.from(en.name, "utf8");
    const d = en.data;
    const crc = crc32(d);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(d.length, 18);
    lh.writeUInt32LE(d.length, 22);
    lh.writeUInt16LE(nb.length, 26);
    lh.writeUInt16LE(0, 28);
    local.push(lh, nb, d);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(d.length, 20);
    ch.writeUInt32LE(d.length, 24);
    ch.writeUInt16LE(nb.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nb);
    offset += lh.length + nb.length + d.length;
  }
  const lb = Buffer.concat(local);
  const cb = Buffer.concat(central);
  const eo = Buffer.alloc(22);
  eo.writeUInt32LE(0x06054b50, 0);
  eo.writeUInt16LE(0, 4);
  eo.writeUInt16LE(0, 6);
  eo.writeUInt16LE(entries.length, 8);
  eo.writeUInt16LE(entries.length, 10);
  eo.writeUInt32LE(cb.length, 12);
  eo.writeUInt32LE(lb.length, 16);
  eo.writeUInt16LE(0, 20);
  return Buffer.concat([lb, cb, eo]);
}
`;

let dir;
const origCwd = process.cwd();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "autograder-test-"));
  process.chdir(dir);
});

afterEach(() => {
  process.chdir(origCwd);
  rmSync(dir, { recursive: true, force: true });
});

function captureStdout(fn) {
  const writes = [];
  const origWrite = process.stdout.write;
  process.stdout.write = (chunk) => {
    writes.push(String(chunk));
    return true;
  };
  let code;
  try {
    code = fn();
  } finally {
    process.stdout.write = origWrite;
  }
  return { code, out: writes.join("") };
}

// 在临时 bin 目录写入一个假可执行命令（Windows 用 .cmd 壳，POSIX 用 sh 壳）。
function writeBin(binDir, name, js) {
  writeFileSync(join(binDir, `${name}.js`), js, "utf8");
  if (process.platform === "win32") {
    writeFileSync(join(binDir, `${name}.cmd`), `@echo off\r\nnode "%~dp0${name}.js" %*\r\n`, "utf8");
  } else {
    writeFileSync(join(binDir, name), `#!/bin/sh\nexec node "$(dirname "$0")/${name}.js" "$@"\n`, {
      mode: 0o755,
    });
  }
}

function fakeBinDir() {
  const b = join(dir, "fakebin");
  mkdirSync(b, { recursive: true });
  return b;
}

// 默认假环境：git/python3/docker 可用、make 失败（无 Makefile 场景的兜底）。
function defaultBin(binDir) {
  writeBin(binDir, "git", `process.stdout.write("Test User\\n");`);
  writeBin(binDir, "python3", `process.exit(0);`);
  writeBin(binDir, "docker", DOCKER_JS);
  writeBin(binDir, "make", MAKE_JS);
}

// 以子进程黑盒方式跑 `grade`，可注入假 bin 目录、额外环境变量和 quiz 答案。
function runGrade({ binDir, env = {}, input = ALL_A, replacePath } = {}) {
  const fullEnv = { ...process.env, ...env };
  fullEnv.PATH =
    replacePath ?? (binDir ? `${binDir}${delimiter}${process.env.PATH ?? ""}` : process.env.PATH);
  return spawnSync(process.execPath, [CLI_PATH, "grade"], {
    cwd: dir,
    input,
    encoding: "utf8",
    env: fullEnv,
  });
}

function readReportFromDisk() {
  return readReport(join(dir, "autograding_report.json"));
}

test("cli grade writes autograding_report.json with all four tasks", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  const res = runGrade({ binDir });
  assert.equal(res.status, 0, res.stderr);
  const path = join(dir, "autograding_report.json");
  assert.ok(existsSync(path));
  const report = readReportFromDisk();
  assert.ok(report.author);
  assert.ok(report.timestamp);
  assert.ok(typeof report.total_score === "number");
  for (const id of ["task1", "task2", "task3", "task4"]) {
    assert.ok(report.tasks[id], `missing ${id}`);
    assert.equal(report.tasks[id].max_score, 100);
  }
});

test("grade produces an encrypted payload that decrypts round-trips", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir });
  const raw = readFileSync(join(dir, "autograding_report.json"), "utf8");
  const parsed = JSON.parse(raw);
  assert.equal(parsed.algorithm, "aes-256-gcm");
  const report = JSON.parse(decrypt(parsed));
  assert.ok(Array.isArray(report.tasks.task1.test_results));
});

test("cli decrypt prints a Markdown dashboard with all four tasks", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir });
  const path = join(dir, "autograding_report.json");
  const { code, out } = captureStdout(() => main(["decrypt", path]));
  assert.equal(code, 0);
  assert.match(out, /# Autograding Report/);
  for (const id of ["task1", "task2", "task3", "task4"]) assert.match(out, new RegExp(id));
  assert.match(out, /Environment Check/);
  assert.match(out, /Docker Installed Check/);
  assert.match(out, /Directory Creation/);
  assert.match(out, /make_all_creates_zip/);
});

test("formatAsMarkdown renders a known report deterministically", () => {
  const report = {
    author: "alice",
    timestamp: "2026-01-01T00:00:00.000Z",
    tasks: {
      task1: {
        score: 50,
        max_score: 100,
        test_results: [
          { name: "Environment Check", passed: true, points: 50 },
          { name: "Git Check", passed: false, points: 0 },
        ],
      },
    },
    total_score: 50,
  };
  const md = formatAsMarkdown(report);
  assert.match(md, /\*\*Author:\*\* alice/);
  assert.match(md, /\*\*Total Score:\*\* 50/);
  assert.match(md, /\| task1 \| 50 \| 100 \|/);
  assert.match(md, /\| Environment Check \| ✅ \| 50 \|/);
  assert.match(md, /\| Git Check \| ❌ \| 0 \|/);
});

test("cli returns non-zero and prints usage for no/unknown command", () => {
  const { code, out } = captureStdout(() => main([]));
  assert.equal(code, 1);
  assert.match(out, /Usage:/);
});

test("cli returns non-zero for decrypt without path", () => {
  const { code } = captureStdout(() => main(["decrypt"]));
  assert.equal(code, 1);
});

test("task1 Git/Python3 checks pass when commands exist in PATH", () => {
  const binDir = fakeBinDir();
  writeBin(binDir, "git", `process.exit(0);`);
  writeBin(binDir, "python3", `process.exit(0);`);
  const res = runGrade({ binDir });
  assert.equal(res.status, 0, res.stderr);
  const t1 = readReportFromDisk().tasks.task1.test_results;
  assert.equal(t1.find((t) => t.name === "Git Check").passed, true);
  assert.equal(t1.find((t) => t.name === "Python3 Check").passed, true);
});

test("task1 Git/Python3 checks fail when commands absent from PATH", () => {
  const emptyDir = join(dir, "emptybin");
  mkdirSync(emptyDir, { recursive: true });
  const res = runGrade({ replacePath: emptyDir });
  assert.equal(res.status, 0, res.stderr);
  const t1 = readReportFromDisk().tasks.task1.test_results;
  assert.equal(t1.find((t) => t.name === "Git Check").passed, false);
  assert.equal(t1.find((t) => t.name === "Python3 Check").passed, false);
});

test("task2 Docker checks pass when docker commands succeed", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir });
  const t2 = readReportFromDisk().tasks.task2;
  assert.equal(t2.score, 100);
  for (const t of t2.test_results) assert.equal(t.passed, true);
});

test("task2 Docker Installed fails when docker is absent from PATH", () => {
  const binDir = fakeBinDir();
  writeBin(binDir, "git", `process.exit(0);`);
  writeBin(binDir, "python3", `process.exit(0);`);
  writeBin(binDir, "make", MAKE_JS);
  runGrade({ binDir });
  const t2 = readReportFromDisk().tasks.task2.test_results;
  assert.equal(t2.find((t) => t.name === "Docker Installed Check").passed, false);
  assert.equal(t2.find((t) => t.name === "Docker Service Running Check").passed, false);
});

test("task2 Container Execution fails when hello-world output is unexpected", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { FAKE_DOCKER_HELLO_OK: "false" } });
  const t2 = readReportFromDisk().tasks.task2.test_results;
  assert.equal(t2.find((t) => t.name === "Container Execution Check").passed, false);
  assert.equal(t2.find((t) => t.name === "Docker Installed Check").passed, true);
});

test("task2 User Permissions fails when docker ps fails (non-macOS)", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { FAKE_DOCKER_PS_OK: "false" } });
  const t2 = readReportFromDisk().tasks.task2.test_results;
  assert.equal(t2.find((t) => t.name === "User Permissions Check").passed, false);
});

test("task3 container operations pass with a running container", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir });
  const t3 = readReportFromDisk().tasks.task3.test_results;
  for (const name of ["Directory Creation", "File Creation", "File Content", "Directory Copy"]) {
    assert.equal(t3.find((t) => t.name === name).passed, true, name);
  }
});

test("task3 container operations start an exited container", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { FAKE_DOCKER_CONTAINER: "exited" } });
  const t3 = readReportFromDisk().tasks.task3.test_results;
  for (const name of ["Directory Creation", "File Creation", "File Content", "Directory Copy"]) {
    assert.equal(t3.find((t) => t.name === name).passed, true, name);
  }
});

test("task3 container operations fail when container is missing", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { FAKE_DOCKER_CONTAINER: "missing" } });
  const t3 = readReportFromDisk().tasks.task3.test_results;
  for (const name of ["Directory Creation", "File Creation", "File Content", "Directory Copy"]) {
    assert.equal(t3.find((t) => t.name === name).passed, false, name);
  }
});

test("task3 quiz awards all 50 points for all-correct answers", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, input: QUIZ_CORRECT.map((a) => `${a}\n`).join("") });
  const t3 = readReportFromDisk().tasks.task3;
  const quizResults = t3.test_results.filter((t) => t.name.startsWith("Quiz Question "));
  assert.equal(quizResults.length, 15);
  assert.equal(t3.score, 100); // 50 操作 + 50 quiz
  for (const t of quizResults) assert.equal(t.passed, true);
});

test("task3 quiz scores 0 for all-wrong answers", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, input: ALL_A });
  const t3 = readReportFromDisk().tasks.task3;
  const quizResults = t3.test_results.filter((t) => t.name.startsWith("Quiz Question "));
  assert.equal(quizResults.length, 15);
  assert.equal(t3.score, 50); // 仅操作部分得分
  for (const t of quizResults) assert.equal(t.passed, false);
});

test("task3 quiz point split is Q1-5=4 and Q6-15=3", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, input: QUIZ_CORRECT.map((a) => `${a}\n`).join("") });
  const quizResults = readReportFromDisk().tasks.task3.test_results.filter((t) =>
    t.name.startsWith("Quiz Question ")
  );
  for (let i = 0; i < 5; i++) assert.equal(quizResults[i].points, 4);
  for (let i = 5; i < 15; i++) assert.equal(quizResults[i].points, 3);
});

test("task4 Makefile checks pass with a working pipeline", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  mkdirSync(join(dir, "input_images"), { recursive: true });
  for (const f of ["cat.jpg", "dog.jpg", "panda.jpg", "pig.jpg"]) writeFileSync(join(dir, "input_images", f), "img");
  writeFileSync(join(dir, "Makefile"), "all:\n\t@echo done\n");
  runGrade({ binDir });
  const t4 = readReportFromDisk().tasks.task4;
  assert.equal(t4.score, 100);
  for (const t of t4.test_results) assert.equal(t.passed, true);
});

test("task4 fails all checks when Makefile is absent", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir });
  const t4 = readReportFromDisk().tasks.task4;
  assert.equal(t4.score, 0);
  for (const t of t4.test_results) assert.equal(t.passed, false);
});

test("task4 zip_contains_all_files fails when zip misses expected files", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  mkdirSync(join(dir, "input_images"), { recursive: true });
  for (const f of ["cat.jpg", "dog.jpg", "panda.jpg", "pig.jpg"]) writeFileSync(join(dir, "input_images", f), "img");
  writeFileSync(join(dir, "Makefile"), "all:\n\t@echo done\n");
  runGrade({ binDir, env: { FAKE_MAKE_ZIP_NAMES: "cat.png,dog.png" } });
  const t4 = readReportFromDisk().tasks.task4.test_results;
  assert.equal(t4.find((t) => t.name === "make_all_creates_zip").passed, true);
  assert.equal(t4.find((t) => t.name === "zip_contains_all_files").passed, false);
});

test("task4 make_clean_works fails when clean leaves artifacts", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  mkdirSync(join(dir, "input_images"), { recursive: true });
  for (const f of ["cat.jpg", "dog.jpg", "panda.jpg", "pig.jpg"]) writeFileSync(join(dir, "input_images", f), "img");
  writeFileSync(join(dir, "Makefile"), "all:\n\t@echo done\n");
  runGrade({ binDir, env: { FAKE_MAKE_CLEAN_OK: "false" } });
  const t4 = readReportFromDisk().tasks.task4.test_results;
  assert.equal(t4.find((t) => t.name === "make_all_creates_zip").passed, true);
  assert.equal(t4.find((t) => t.name === "make_clean_works").passed, false);
});