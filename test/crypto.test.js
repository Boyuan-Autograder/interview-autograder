import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { encrypt, decrypt, getSecretKey } from "../dist/crypto.js";

test("encrypt then decrypt returns the original plaintext", () => {
  const plain = JSON.stringify({ score: 100, author: "alice" });
  const payload = encrypt(plain);
  assert.equal(decrypt(payload), plain);
});

test("produces a payload with iv, ciphertext, tag, algorithm", () => {
  const payload = encrypt("hello");
  assert.equal(payload.algorithm, "aes-256-gcm");
  assert.ok(payload.iv);
  assert.ok(payload.ciphertext);
  assert.ok(payload.tag);
});

test("uses a fresh random nonce per encryption", () => {
  const a = encrypt("same");
  const b = encrypt("same");
  assert.notEqual(a.iv, b.iv);
});

test("detects tampering of the ciphertext (auth tag fails)", () => {
  const payload = encrypt("secret content");
  const buf = Buffer.from(payload.ciphertext, "base64");
  buf[0] = buf[0] ^ 0xff;
  const tampered = { ...payload, ciphertext: buf.toString("base64") };
  assert.throws(() => decrypt(tampered));
});

test("default secret key is 32 bytes (AES-256)", () => {
  const key = getSecretKey();
  assert.equal(Buffer.from(key).length, 32);
});

// 防漂移回归测试：解密 docs/test-vectors.json 中的冻结向量，明文必须严格一致。
// 信封格式任何改动（tag 位置、IV 长度、base64 变体、密钥派生）都会使本测试变红，
// 契约漂移在工具仓内部被拦截（ADR-0001）。
test("anti-drift: decrypts the frozen contract vectors (docs/test-vectors.json)", () => {
  const { vectors } = JSON.parse(
    readFileSync(new URL("../docs/test-vectors.json", import.meta.url), "utf8")
  );
  assert.ok(vectors.length >= 1, "at least one frozen vector");
  for (const vector of vectors) {
    // 信封字段本身也是契约的一部分:decrypt() 硬编码算法、从不读 payload.algorithm,
    // 若不显式断言,算法标识与 IV/tag 字节长度被改动时测试仍会保持绿色(报告单格式契约 §2)。
    assert.equal(vector.payload.algorithm, "aes-256-gcm");
    assert.equal(Buffer.from(vector.payload.iv, "base64").length, 12);
    assert.equal(Buffer.from(vector.payload.tag, "base64").length, 16);
    const prevSecret = process.env.AUTOGRADING_SECRET;
    try {
      if (vector.key_path === "env") {
        process.env.AUTOGRADING_SECRET = vector.secret_b64;
      } else {
        delete process.env.AUTOGRADING_SECRET;
      }
      assert.equal(decrypt(vector.payload), vector.plaintext);
    } finally {
      if (prevSecret === undefined) delete process.env.AUTOGRADING_SECRET;
      else process.env.AUTOGRADING_SECRET = prevSecret;
    }
  }
});