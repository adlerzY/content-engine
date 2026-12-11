import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";

function getKey(): Buffer {
  const secret = process.env.APP_ENCRYPTION_KEY?.trim() || "";
  if (secret.length < 32) {
    throw new Error("APP_ENCRYPTION_KEY must be configured with at least 32 characters.");
  }
  // The key is derived deterministically so existing encrypted values remain
  // readable across deployments. Never rotate APP_ENCRYPTION_KEY without
  // decrypting and re-encrypting every stored provider key first.
  return createHash("sha256").update(secret, "utf8").digest();
}

export function encryptionStatus(): { ready: boolean; configured: boolean; validLength: boolean } {
  const length = process.env.APP_ENCRYPTION_KEY?.trim().length || 0;
  return { ready: length >= 32, configured: length > 0, validLength: length >= 32 };
}

export function encryptionReady(): boolean {
  return encryptionStatus().ready;
}

export function encryptSecret(plainText: string): string {
  if (!plainText) throw new Error("The API key is empty.");
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("hex"), tag.toString("hex"), encrypted.toString("hex")].join(":");
}

export function decryptSecret(value: string): string {
  const [version, ivHex, tagHex, dataHex, extra] = value.split(":");
  if (version !== VERSION || !ivHex || !tagHex || !dataHex || extra !== undefined) {
    throw new Error("Stored API key has an unsupported encrypted format.");
  }
  const iv = Buffer.from(ivHex, "hex");
  const tag = Buffer.from(tagHex, "hex");
  const encrypted = Buffer.from(dataHex, "hex");
  if (iv.length !== 12 || tag.length !== 16 || encrypted.length === 0) {
    throw new Error("Stored API key is corrupted.");
  }
  const decipher = createDecipheriv(ALGORITHM, getKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

export function keyHint(value: string): string {
  const clean = value.trim();
  return clean.length <= 4 ? "••••" : `••••${clean.slice(-4)}`;
}
