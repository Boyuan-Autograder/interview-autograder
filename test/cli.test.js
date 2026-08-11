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

const TASK_IDS = ["task1", "task2", "task3", "task4", "task5"];

// 假 docker：通过环境变量开关控制各项检查的 pass/fail，避免依赖真实 Docker。
// 覆盖 task2 的 compose 检查、task3 的容器操作 + tar 打包。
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
    if (a[2] === "tar") console.log("challenge/data.txt");
    process.exit(0);
  }
  if (a[2] === "cat") console.log("wrong content");
  process.exit(1);
}
if (a[0] === "compose") {
  const sub = a.find((x) => ["version", "ps"].includes(x));
  if (sub === "version") process.exit(ok(e.FAKE_DOCKER_COMPOSE_OK) ? 0 : 1);
  // grader 不再调 up/down（ADR-0002）；ps 由 FAKE_NGINX_RUNNING 决定容器是否在运行。
  if (sub === "ps") {
    if (ok(e.FAKE_NGINX_RUNNING)) { console.log("autograding-task2-nginx Running"); process.exit(0); }
    console.log(""); process.exit(1);
  }
  process.exit(0);
}
process.exit(0);
`;

// 假 curl：模拟 nginx 默认页，用于 task2 的 Compose 拉起验证。
const CURL_JS = `
const e = process.env;
if ((e.FAKE_CURL_OK ?? "true") === "false") process.exit(1);
console.log(e.FAKE_CURL_BODY || "<html>Welcome to nginx!</html>");
process.exit(0);
`;

// 假 make：模拟候选人的 Makefile 流水线（建 output_images + zip、clean 清理）。
// 支持 grader 以 `make -C <dir> [target]` 调用（task4 工作区在 task4/ 子目录）。
const MAKE_JS = `
const fs = require("fs");
const path = require("path");
const args = process.argv.slice(2);
const e = process.env;
if (args[0] === "-C" && args[1]) { process.chdir(args[1]); args.splice(0, 2); }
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

// 假 node：只在 `node --version` 时输出可控版本，其余参数原样转发给真实 node。
// 关键：Windows 下 .cmd 壳必须用真实 node 的绝对路径调用 node.js，否则 fakebin 里的其它 .cmd
// stub（docker/git/make 都是 `node "%~dp0xxx.js"`）在 PATH 派生时会命中这个假 node.cmd，
// 引发 .cmd→.cmd 无 call 递归，CMD 解析失败（exit 255 "语法不正确"）。
function writeNodeShim(binDir) {
  const realNode = process.execPath;
  writeFileSync(join(binDir, "node.js"),
    `if (process.argv[2] === "--version") { console.log(process.env.FAKE_NODE_VERSION || "v20.10.0"); process.exit(0); }
const { spawn } = require("child_process");
spawn(${JSON.stringify(realNode)}, process.argv.slice(2), { stdio: "inherit" }).on("exit", (c) => process.exit(c ?? 1));`);
  if (process.platform === "win32") {
    writeFileSync(join(binDir, "node.cmd"), `@echo off\r\n"${realNode}" "%~dp0node.js" %*\r\n`);
  } else {
    writeFileSync(join(binDir, "node"), `#!/bin/sh\nexec "${realNode}" "$(dirname "$0")/node.js" "$@"\n`, { mode: 0o755 });
  }
}

// 带版本输出的假 git（task1 版本检查 + task5）。
const GIT_JS = `
const e = process.env;
if (process.argv[2] === "--version") {
  console.log(e.FAKE_GIT_VERSION || "git version 2.39.0");
  process.exit(0);
}
process.stdout.write("Test User\\n");
`;

// task1 之外的假命令：docker/make/curl/node/python3（task5 测试单独排除 git）。
// 注意：假 node 会把非 --version 的调用转发给真实 node —— 否则 PATH 里 fakebin 排最前，git/docker/.cmd 壳
// 内的嵌套 `node "%~dp0xxx.js"` 会命中假 node 而非真实 node，导致内层 stub 静默失败。
function writeToolBins(binDir) {
  writeBin(binDir, "docker", DOCKER_JS);
  writeBin(binDir, "make", MAKE_JS);
  writeBin(binDir, "curl", CURL_JS);
  writeNodeShim(binDir);
  writeBin(binDir, "python3", `const e=process.env; if(process.argv[2]==="--version"){console.log(e.FAKE_PY_VERSION||"Python 3.11.5");} process.exit(0);`);
  writeBin(binDir, "ssh-add", `const e=process.env; if((e.FAKE_SSH_ADD_OK??"true")==="true"){console.log("256 SHA256:abc ~/.ssh/id_ed25519.pub (ED25519)"); process.exit(0);} console.log("The agent has no identities."); process.exit(1);`);
  writeBin(binDir, "ssh-keygen", `const e=process.env; if((e.FAKE_SSH_KEYGEN_OK??"true")==="true"){console.log("256 SHA256:abc ~/.ssh/id_ed25519.pub (ED25519)"); process.exit(0);} process.exit(1);`);
}

// 默认假环境：全部命令可用（task5 用假 git，仅测非 task5 场景）。
function defaultBin(binDir) {
  writeToolBins(binDir);
  writeBin(binDir, "git", GIT_JS);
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
    timeout: 120000,
  });
}

function readReportFromDisk() {
  return readReport(join(dir, "autograding_report.json"));
}

function setupSshDir(withKey) {
  const sshHome = join(dir, "sshhome");
  if (withKey) {
    const ssh = join(sshHome, ".ssh");
    mkdirSync(ssh, { recursive: true });
    writeFileSync(join(ssh, "id_ed25519.pub"), "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI abc@test\n");
  }
  // Windows 用 USERPROFILE，POSIX 用 HOME。
  return { HOME: sshHome, USERPROFILE: sshHome };
}

test("cli grade writes autograding_report.json with all five tasks", () => {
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
  for (const id of TASK_IDS) {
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

test("cli decrypt prints a Markdown dashboard with all five tasks", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir });
  const path = join(dir, "autograding_report.json");
  const { code, out } = captureStdout(() => main(["decrypt", path]));
  assert.equal(code, 0);
  assert.match(out, /# Autograding Report/);
  for (const id of TASK_IDS) assert.match(out, new RegExp(id));
  assert.match(out, /Environment Check/);
  assert.match(out, /Docker Installed Check/);
  assert.match(out, /Directory Creation/);
  assert.match(out, /make_all_creates_zip/);
  assert.match(out, /Branch Creation/);
});

test("formatAsMarkdown renders a known report deterministically", () => {
  const report = {
    author: "alice",
    timestamp: "2026-01-01T00:00:00.000Z",
    tasks: {
      task1: {
        score: 30,
        max_score: 100,
        test_results: [
          { name: "Environment Check", passed: true, points: 30 },
          { name: "Git Check", passed: false, points: 0 },
        ],
      },
    },
    total_score: 30,
  };
  const md = formatAsMarkdown(report);
  assert.match(md, /\*\*Author:\*\* alice/);
  assert.match(md, /\*\*Total Score:\*\* 30/);
  assert.match(md, /\| task1 \| 30 \| 100 \|/);
  assert.match(md, /\| Environment Check \| ✅ \| 30 \|/);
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

// ── task1 ────────────────────────────────────────────────────────────────

test("task1 version checks pass when commands exist at compliant versions", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: setupSshDir(true) });
  const results = readReportFromDisk().tasks.task1.test_results;
  // OS/WSL 检查依赖宿主机平台，非 Linux/macOS 上必然判不通过（不可 stub）。
  assert.equal(results.find((x) => x.name === "Git Check").passed, true);
  assert.equal(results.find((x) => x.name === "Python3 Check").passed, true);
  assert.equal(results.find((x) => x.name === "Node.js Check").passed, true);
  assert.equal(results.find((x) => x.name === "SSH Configuration Check").passed, true);
  const env = results.find((x) => x.name === "Environment Check");
  assert.equal(env.passed, process.platform === "linux" || process.platform === "darwin");
});

test("task1 version checks fail when commands are absent from PATH", () => {
  const emptyDir = join(dir, "emptybin");
  mkdirSync(emptyDir, { recursive: true });
  runGrade({ replacePath: emptyDir });
  const results = readReportFromDisk().tasks.task1.test_results;
  assert.equal(results.find((x) => x.name === "Git Check").passed, false);
  assert.equal(results.find((x) => x.name === "Python3 Check").passed, false);
  assert.equal(results.find((x) => x.name === "Node.js Check").passed, false);
});

test("task1 version checks fail when installed version is below minimum", () => {
  const binDir = fakeBinDir();
  writeToolBins(binDir);
  writeBin(binDir, "git",
    `const e=process.env; if(process.argv[2]==="--version"){console.log(e.FAKE_GIT_VERSION||"git version 2.20.0");process.exit(0);} process.stdout.write("U\\n");`);
  runGrade({
    binDir,
    env: {
      FAKE_GIT_VERSION: "git version 2.20.0",
      FAKE_PY_VERSION: "Python 3.9.2",
      FAKE_NODE_VERSION: "v18.17.0",
    },
  });
  const results = readReportFromDisk().tasks.task1.test_results;
  assert.equal(results.find((x) => x.name === "Git Check").passed, false);
  assert.equal(results.find((x) => x.name === "Python3 Check").passed, false);
  assert.equal(results.find((x) => x.name === "Node.js Check").passed, false);
});

test("task1 SSH check fails when no public key exists", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: setupSshDir(false) });
  const results = readReportFromDisk().tasks.task1.test_results;
  assert.equal(results.find((x) => x.name === "SSH Configuration Check").passed, false);
});

test("task1 SSH check fails when ssh-add shows no identities", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { ...setupSshDir(true), FAKE_SSH_ADD_OK: "false" } });
  const results = readReportFromDisk().tasks.task1.test_results;
  assert.equal(results.find((x) => x.name === "SSH Configuration Check").passed, false);
});

test("task1 SSH check fails when ssh-keygen cannot parse the key", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { ...setupSshDir(true), FAKE_SSH_KEYGEN_OK: "false" } });
  const results = readReportFromDisk().tasks.task1.test_results;
  assert.equal(results.find((x) => x.name === "SSH Configuration Check").passed, false);
});

test("task1 score partition: Git=15, Py=15, Node=20, SSH=20, OS remainder=30", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: setupSshDir(true) });
  const report = readReportFromDisk().tasks.task1;
  const byName = Object.fromEntries(report.test_results.map((r) => [r.name, r]));
  // 各平台无关检查通过时得分应为声明值；失败时得 0。
  assert.equal(byName["Git Check"].passed ? byName["Git Check"].points : 0, 15);
  assert.equal(byName["Python3 Check"].passed ? byName["Python3 Check"].points : 0, 15);
  assert.equal(byName["Node.js Check"].passed ? byName["Node.js Check"].points : 0, 20);
  assert.equal(byName["SSH Configuration Check"].passed ? byName["SSH Configuration Check"].points : 0, 20);
  // OS/WSL 声明 30 分：通过时 30，失败（非 Linux/macOS）时 0。
  const env = byName["Environment Check"];
  assert.ok([0, 30].includes(env.points));
  // 各检查声明分值之和 == 满分 100（不依赖宿主是否全过）。
  const declared = [30, 15, 15, 20, 20].reduce((a, b) => a + b, 0);
  assert.equal(declared, 100);
  assert.equal(report.max_score, 100);
});

// ── task2 ────────────────────────────────────────────────────────────────

test("task2 Docker + Compose checks pass when all commands succeed", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir });
  const t2 = readReportFromDisk().tasks.task2;
  assert.equal(t2.score, 100);
  for (const t of t2.test_results) assert.equal(t.passed, true);
});

test("task2 Docker Installed fails when docker is absent from PATH", () => {
  const binDir = fakeBinDir();
  writeToolBins(binDir);
  writeBin(binDir, "git", GIT_JS);
  // 移除 docker stub：只留 make/curl/node/python3/ssh。
  rmSync(join(binDir, "docker.cmd"), { force: true });
  rmSync(join(binDir, "docker.js"), { force: true });
  if (process.platform !== "win32") rmSync(join(binDir, "docker"), { force: true });
  runGrade({ binDir });
  const t2 = readReportFromDisk().tasks.task2.test_results;
  assert.equal(t2.find((x) => x.name === "Docker Installed Check").passed, false);
  assert.equal(t2.find((x) => x.name === "Docker Service Running Check").passed, false);
});

test("task2 Container Execution fails when hello-world output is unexpected", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { FAKE_DOCKER_HELLO_OK: "false" } });
  const t2 = readReportFromDisk().tasks.task2.test_results;
  assert.equal(t2.find((x) => x.name === "Container Execution Check").passed, false);
  assert.equal(t2.find((x) => x.name === "Docker Installed Check").passed, true);
});

test("task2 User Permissions fails when docker ps fails (non-macOS)", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { FAKE_DOCKER_PS_OK: "false" } });
  const t2 = readReportFromDisk().tasks.task2.test_results;
  assert.equal(t2.find((x) => x.name === "User Permissions Check").passed, false);
});

test("task2 Compose Installed fails when docker compose version fails", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { FAKE_DOCKER_COMPOSE_OK: "false" } });
  const t2 = readReportFromDisk().tasks.task2.test_results;
  assert.equal(t2.find((x) => x.name === "Docker Compose Installed Check").passed, false);
});
test("task2 Nginx Service Reachable Check fails when curl misses nginx page", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { FAKE_CURL_BODY: "<html>error page</html>" } });
  const t2 = readReportFromDisk().tasks.task2.test_results;
  assert.equal(t2.find((x) => x.name === "Nginx Service Reachable Check").passed, false);
});

test("task2 Nginx Service Reachable Check fails when nginx not reachable", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  // 候选人忘了先 up：ps 显示容器不在 + curl 连接失败
  runGrade({ binDir, env: { FAKE_NGINX_RUNNING: "false", FAKE_CURL_OK: "false" } });
  const t2 = readReportFromDisk().tasks.task2.test_results;
  assert.equal(t2.find((x) => x.name === "Nginx Service Reachable Check").passed, false);
});

test("task2 all checks sum to 100 points", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir });
  const results = readReportFromDisk().tasks.task2.test_results;
  assert.equal(results.reduce((s, r) => s + r.points, 0), 100);
});

// ── task3 ────────────────────────────────────────────────────────────────

const TASK3_OPS = ["Directory Creation", "File Creation", "File Content", "Directory Copy", "Tar Packaging"];

test("task3 container operations pass with a running container", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir });
  const t3 = readReportFromDisk().tasks.task3.test_results;
  for (const name of TASK3_OPS) {
    assert.equal(t3.find((x) => x.name === name).passed, true, name);
  }
});

test("task3 container operations start an exited container", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { FAKE_DOCKER_CONTAINER: "exited" } });
  const t3 = readReportFromDisk().tasks.task3.test_results;
  for (const name of TASK3_OPS) {
    assert.equal(t3.find((x) => x.name === name).passed, true, name);
  }
});

test("task3 container operations fail when container is missing", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { FAKE_DOCKER_CONTAINER: "missing" } });
  const t3 = readReportFromDisk().tasks.task3.test_results;
  for (const name of TASK3_OPS) {
    assert.equal(t3.find((x) => x.name === name).passed, false, name);
  }
});

test("task3 Tar Packaging fails when exec fails inside the container", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { FAKE_DOCKER_EXEC_OK: "false" } });
  const t3 = readReportFromDisk().tasks.task3.test_results;
  assert.equal(t3.find((x) => x.name === "Tar Packaging").passed, false);
});

test("task3 file operations sum to 50 points", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir });
  const ops = readReportFromDisk().tasks.task3.test_results.filter((x) =>
    TASK3_OPS.includes(x.name)
  );
  assert.equal(ops.length, 5);
  assert.equal(ops.reduce((s, r) => s + r.points, 0), 50);
});

test("task3 quiz awards all 50 points for all-correct answers", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { AUTOGRADING_ANSWERS: QUIZ_CORRECT.join(",") } });
  const t3 = readReportFromDisk().tasks.task3;
  const quizResults = t3.test_results.filter((x) => x.name.startsWith("Quiz Question "));
  assert.equal(quizResults.length, 15);
  assert.equal(t3.score, 100); // 50 操作 + 50 quiz
  for (const q of quizResults) assert.equal(q.passed, true);
});

test("task3 quiz scores 0 for all-wrong answers", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { AUTOGRADING_ANSWERS: Array(15).fill("A").join(",") } });
  const t3 = readReportFromDisk().tasks.task3;
  const quizResults = t3.test_results.filter((x) => x.name.startsWith("Quiz Question "));
  assert.equal(quizResults.length, 15);
  assert.equal(t3.score, 50); // 仅操作部分得分
  for (const q of quizResults) assert.equal(q.passed, false);
});

test("task3 quiz point split is Q1-5=4 and Q6-15=3", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir, env: { AUTOGRADING_ANSWERS: QUIZ_CORRECT.join(",") } });
  const quizResults = readReportFromDisk().tasks.task3.test_results.filter((x) =>
    x.name.startsWith("Quiz Question ")
  );
  for (let i = 0; i < 5; i++) assert.equal(quizResults[i].points, 4);
  for (let i = 5; i < 15; i++) assert.equal(quizResults[i].points, 3);
});

test("task3 quiz scores 0 in non-interactive mode without answers (no hang)", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  const res = runGrade({ binDir, env: { AUTOGRADING_ANSWERS: "" } });
  assert.equal(res.status, 0, res.stderr);
  const quizResults = readReportFromDisk().tasks.task3.test_results.filter((x) =>
    x.name.startsWith("Quiz Question ")
  );
  assert.equal(quizResults.length, 15);
  assert.equal(quizResults.filter((q) => q.passed).length, 0);
  assert.match(res.stdout, /quiz answers not provided/);
});

test("grade --answers flag feeds quiz answers without stdin", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  const fullEnv = { ...process.env };
  fullEnv.PATH = `${binDir}${delimiter}${process.env.PATH ?? ""}`;
  const res = spawnSync(
    process.execPath,
    [CLI_PATH, "grade", "--answers", QUIZ_CORRECT.join(",")],
    { cwd: dir, encoding: "utf8", env: fullEnv, timeout: 120000 }
  );
  assert.equal(res.status, 0, res.stderr);
  const quizResults = readReportFromDisk().tasks.task3.test_results.filter((x) =>
    x.name.startsWith("Quiz Question ")
  );
  assert.equal(quizResults.length, 15);
  for (const q of quizResults) assert.equal(q.passed, true);
});

// ── task4（工作区在 task4/ 子目录）────────────────────────────────────────

function setupTask4Workspace() {
  const task4 = join(dir, "task4");
  mkdirSync(join(task4, "input_images"), { recursive: true });
  for (const f of ["cat.jpg", "dog.jpg", "panda.jpg", "pig.jpg"]) {
    writeFileSync(join(task4, "input_images", f), "img");
  }
  writeFileSync(join(task4, "Makefile"), "all:\n\t@echo done\n");
}

test("task4 Makefile checks pass with a working pipeline in task4/", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  setupTask4Workspace();
  runGrade({ binDir });
  const t4 = readReportFromDisk().tasks.task4;
  assert.equal(t4.score, 100);
  for (const x of t4.test_results) assert.equal(x.passed, true);
});

test("task4 fails all checks when Makefile is absent", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  runGrade({ binDir });
  const t4 = readReportFromDisk().tasks.task4;
  assert.equal(t4.score, 0);
  for (const x of t4.test_results) assert.equal(x.passed, false);
});

test("task4 fails all checks when task4 dir has no Makefile (root Makefile ignored)", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  // 根目录放 Makefile，task4/ 不建——应被忽略。
  writeFileSync(join(dir, "Makefile"), "all:\n\t@echo done\n");
  runGrade({ binDir });
  const t4 = readReportFromDisk().tasks.task4;
  assert.equal(t4.score, 0);
});

test("task4 zip_contains_all_files fails when zip misses expected files", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  setupTask4Workspace();
  runGrade({ binDir, env: { FAKE_MAKE_ZIP_NAMES: "cat.png,dog.png" } });
  const t4 = readReportFromDisk().tasks.task4.test_results;
  assert.equal(t4.find((x) => x.name === "make_all_creates_zip").passed, true);
  assert.equal(t4.find((x) => x.name === "zip_contains_all_files").passed, false);
});

test("task4 make_clean_works fails when clean leaves artifacts", () => {
  const binDir = fakeBinDir();
  defaultBin(binDir);
  setupTask4Workspace();
  runGrade({ binDir, env: { FAKE_MAKE_CLEAN_OK: "false" } });
  const t4 = readReportFromDisk().tasks.task4.test_results;
  assert.equal(t4.find((x) => x.name === "make_all_creates_zip").passed, true);
  assert.equal(t4.find((x) => x.name === "make_clean_works").passed, false);
});

// ── task5（用真 git 夹具，本机 git 是本地确定性命令）─────────────────────

const FIXED_GREET = '#!/bin/bash\nname="博远"\necho "Hello, $name!"\n';
const BUGGY_GREET = '#!/bin/bash\nname="博远"\necho "Hello, $nam!"\n';

function writeGreet(content) {
  mkdirSync(join(dir, "task5"), { recursive: true });
  writeFileSync(join(dir, "task5", "greet.sh"), content, "utf8");
}

// 建一个真实 git 仓库夹具（只含 task5/greet.sh），返回一个不覆写 git 的 bin 目录。
function setupGitRepo() {
  const binDir = fakeBinDir();
  writeToolBins(binDir); // docker/make/curl/node/python3/ssh，不含 git
  const git = (...args) => {
    const res = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(res.status, 0, `git ${args.join(" ")} failed: ${res.stderr}`);
    return res.stdout;
  };
  git("init", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@test");
  // 关闭 CRLF 转换，保证工作区 greet.sh 保持 LF —— 否则 Windows 上 checkout 会把行尾
  // 转成 CRLF，$name 变量尾随 \r，bash 输出 "Hello, 博远\r!" 与预期不符。
  git("config", "core.autocrlf", "false");
  return { binDir, git };
}

const t5 = (name) =>
  readReportFromDisk().tasks.task5.test_results.find((x) => x.name === name);

test("task5 all checks pass for a complete fix-and-merge workflow", () => {
  const { binDir, git } = setupGitRepo();
  writeGreet(BUGGY_GREET);
  git("add", ".");
  git("commit", "-m", "init greet script");
  git("checkout", "-b", "task5-git");
  writeGreet(FIXED_GREET);
  git("add", "task5/greet.sh");
  git("commit", "-m", "task5: fix variable name typo");
  git("checkout", "main");
  git("merge", "--no-ff", "task5-git", "-m", "task5: merge fix");
  runGrade({ binDir });
  const report = readReportFromDisk().tasks.task5;
  assert.equal(report.score, 100, JSON.stringify(report.test_results));
  for (const x of report.test_results) assert.equal(x.passed, true);
});

test("task5 works with a fast-forward merge too", () => {
  const { binDir, git } = setupGitRepo();
  writeGreet(BUGGY_GREET);
  git("add", ".");
  git("commit", "-m", "init greet script");
  git("checkout", "-b", "task5-git");
  writeGreet(FIXED_GREET);
  git("add", "task5/greet.sh");
  git("commit", "-m", "task5: fix typo");
  git("checkout", "main");
  git("merge", "task5-git"); // ff
  runGrade({ binDir });
  assert.equal(readReportFromDisk().tasks.task5.score, 100);
});

test("task5 scores 0 when no task5-git branch exists", () => {
  const { binDir, git } = setupGitRepo();
  writeGreet(BUGGY_GREET);
  git("add", ".");
  git("commit", "-m", "init greet script");
  runGrade({ binDir });
  const report = readReportFromDisk().tasks.task5;
  for (const x of report.test_results) assert.equal(x.passed, false);
  assert.equal(report.score, 0);
});

test("task5 commit check fails when branch has no commit", () => {
  const { binDir, git } = setupGitRepo();
  writeGreet(BUGGY_GREET);
  git("add", ".");
  git("commit", "-m", "init greet script");
  git("checkout", "-b", "task5-git"); // 建分支但不提交
  git("checkout", "main");
  runGrade({ binDir });
  assert.equal(t5("Branch Creation").passed, true);
  assert.equal(t5("Commit").passed, false);
  assert.equal(readReportFromDisk().tasks.task5.score, 30);
});

test("task5 commit check fails when commit does not touch greet.sh", () => {
  const { binDir, git } = setupGitRepo();
  writeGreet(BUGGY_GREET);
  git("add", ".");
  git("commit", "-m", "init greet script");
  git("checkout", "-b", "task5-git");
  writeFileSync(join(dir, "other.txt"), "unrelated");
  git("add", ".");
  git("commit", "-m", "task5: unrelated change");
  git("checkout", "main");
  runGrade({ binDir });
  assert.equal(t5("Branch Creation").passed, true);
  assert.equal(t5("Commit").passed, false);
  assert.equal(readReportFromDisk().tasks.task5.score, 30);
});

test("task5 commit check fails when commit message lacks task5", () => {
  const { binDir, git } = setupGitRepo();
  writeGreet(BUGGY_GREET);
  git("add", ".");
  git("commit", "-m", "init greet script");
  git("checkout", "-b", "task5-git");
  writeGreet(FIXED_GREET);
  git("add", "task5/greet.sh");
  git("commit", "-m", "fix greeting"); // 无 task5 子串
  git("checkout", "main");
  runGrade({ binDir });
  assert.equal(t5("Commit").passed, false);
});

test("task5 merge check fails when fix is not merged to main", () => {
  const { binDir, git } = setupGitRepo();
  writeGreet(BUGGY_GREET);
  git("add", ".");
  git("commit", "-m", "init greet script");
  git("checkout", "-b", "task5-git");
  writeGreet(FIXED_GREET);
  git("add", "task5/greet.sh");
  git("commit", "-m", "task5: fix typo");
  // 不合并，切回 main（main 上 greet 仍是坏的）
  git("checkout", "main");
  runGrade({ binDir });
  assert.equal(t5("Branch Creation").passed, true);
  assert.equal(t5("Commit").passed, true);
  assert.equal(t5("Merge / Verify").passed, false);
  assert.equal(readReportFromDisk().tasks.task5.score, 60);
});

test("task5 score partition: Branch=30, Commit=30, Merge=40", () => {
  const { binDir, git } = setupGitRepo();
  writeGreet(BUGGY_GREET);
  git("add", ".");
  git("commit", "-m", "init greet script");
  git("checkout", "-b", "task5-git");
  writeGreet(FIXED_GREET);
  git("add", "task5/greet.sh");
  git("commit", "-m", "task5: fix typo");
  git("checkout", "main");
  git("merge", "task5-git");
  runGrade({ binDir });
  const report = readReportFromDisk().tasks.task5;
  assert.equal(report.max_score, 100);
  const declared = [30, 30, 40].reduce((a, b) => a + b, 0);
  assert.equal(declared, 100);
  assert.equal(t5("Branch Creation").points, 30);
  assert.equal(t5("Commit").points, 30);
  assert.equal(t5("Merge / Verify").points, 40);
});

