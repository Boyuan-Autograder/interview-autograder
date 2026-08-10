import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

export interface EncryptedPayload {
  algorithm: string;
  iv: string; // base64
  ciphertext: string; // base64
  tag: string; // base64
}

const ALGORITHM = "aes-256-gcm" as const;

// 默认密钥：与旧仓库 etc/config 一致（base64 of "YourKeyIs16Bytes"），
// SHA-256 派生为 32 字节以满足 AES-256。可通过 AUTOGRADING_SECRET 覆盖。
const DEFAULT_SECRET_B64 = "WW91cktleUlzMTZCeXRlcw==";

export function getSecretKey(): Buffer {
  const b64 = process.env.AUTOGRADING_SECRET ?? DEFAULT_SECRET_B64;
  return createHash("sha256").update(base64ToBuffer(b64)).digest();
}

function base64ToBuffer(b64: string): Buffer {
  return Buffer.from(b64, "base64");
}

export function encrypt(plaintext: string): EncryptedPayload {
  const key = getSecretKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return {
    algorithm: ALGORITHM,
    iv: iv.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    tag: tag.toString("base64"),
  };
}

export function decrypt(payload: EncryptedPayload): string {
  const key = getSecretKey();
  const iv = base64ToBuffer(payload.iv);
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(base64ToBuffer(payload.tag));
  const decrypted = Buffer.concat([
    decipher.update(base64ToBuffer(payload.ciphertext)),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}