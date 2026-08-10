import { test } from "node:test";
import assert from "node:assert/strict";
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