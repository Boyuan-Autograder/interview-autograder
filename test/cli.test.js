import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, delimiter } from "node:path";
import { main } from "../dist/cli.js";
import { readReport, formatAsMarkdown } from "../dist/report.js";
import { decrypt } from "../dist/crypto.js";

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

test("cli grade writes autograding_report.json and decrypts to a valid report", () => {
  const { code } = captureStdout(() => main(["grade"]));
  assert.equal(code, 0);
  const path = join(dir, "autograding_report.json");
  assert.ok(existsSync(path));
  const report = readReport(path);
  assert.ok(report.author);
  assert.ok(report.timestamp);
  assert.ok(typeof report.total_score === "number");
  assert.ok(report.tasks.task1);
  assert.equal(report.tasks.task1.max_score, 100);
});

test("grade produces an encrypted payload that decrypts round-trips", () => {
  main(["grade"]);
  const raw = readFileSync(join(dir, "autograding_report.json"), "utf8");
  const parsed = JSON.parse(raw);
  assert.equal(parsed.algorithm, "aes-256-gcm");
  const report = JSON.parse(decrypt(parsed));
  assert.ok(Array.isArray(report.tasks.task1.test_results));
});

test("cli decrypt prints a Markdown dashboard with task1 details", () => {
  main(["grade"]);
  const path = join(dir, "autograding_report.json");
  const { code, out } = captureStdout(() => main(["decrypt", path]));
  assert.equal(code, 0);
  assert.match(out, /# Autograding Report/);
  assert.match(out, /task1/);
  assert.match(out, /Environment Check/);
  assert.match(out, /Git Check/);
  assert.match(out, /Python3 Check/);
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
  // create a bin dir with fake `git` and `python3` executables
  const binDir = join(dir, "fakebin");
  mkdirSync(binDir, { recursive: true });
  for (const name of ["git", "python3"]) {
    const p = process.platform === "win32" ? `${name}.cmd` : name;
    writeFileSync(join(binDir, p), "@echo off\r\necho fake\r\n", { mode: 0o755 });
  }
  const origPath = process.env.PATH;
  process.env.PATH = `${binDir}${delimiter}${origPath ?? ""}`;
  try {
    main(["grade"]);
    const report = readReport(join(dir, "autograding_report.json"));
    const t1 = report.tasks.task1.test_results;
    const git = t1.find((t) => t.name === "Git Check");
    const py = t1.find((t) => t.name === "Python3 Check");
    assert.equal(git.passed, true);
    assert.equal(py.passed, true);
  } finally {
    process.env.PATH = origPath;
  }
});

test("task1 Git/Python3 checks fail when commands absent from PATH", () => {
  const origPath = process.env.PATH;
  const emptyDir = join(dir, "emptybin");
  mkdirSync(emptyDir, { recursive: true });
  process.env.PATH = emptyDir;
  try {
    main(["grade"]);
    const report = readReport(join(dir, "autograding_report.json"));
    const t1 = report.tasks.task1.test_results;
    const git = t1.find((t) => t.name === "Git Check");
    const py = t1.find((t) => t.name === "Python3 Check");
    assert.equal(git.passed, false);
    assert.equal(py.passed, false);
  } finally {
    process.env.PATH = origPath;
  }
});