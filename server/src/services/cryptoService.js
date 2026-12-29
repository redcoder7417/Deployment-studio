import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import env from '../config/env.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const cachedDeviceKeys = new Map();

function resolveOrCreateDeviceKeyHex() {
  const keyFilePath = path.join(path.dirname(env.dataFilePath), '.device-key');
  if (cachedDeviceKeys.has(keyFilePath)) {
    return cachedDeviceKeys.get(keyFilePath);
  }
  try {
    const existing = fs.readFileSync(keyFilePath, 'utf8').trim();
    if (/^[0-9a-fA-F]{64}$/.test(existing)) {
      cachedDeviceKeys.set(keyFilePath, existing);
      return existing;
    }
  } catch {
    // Generate persistent local key on first standalone run
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(path.dirname(keyFilePath), { recursive: true });
  fs.writeFileSync(keyFilePath, generated, { encoding: 'utf8', mode: 0o600 });
  cachedDeviceKeys.set(keyFilePath, generated);
  return generated;
}

function getKeyBuffer() {
  const rawKey = env.encryptionKey || resolveOrCreateDeviceKeyHex();

  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, 'hex');
  }

  // Fallback: derive deterministic 32-byte key if user supplied a passphrase
  return crypto.createHash('sha256').update(rawKey).digest();
}

/**
 * Encrypts sensitive token strings using AES-256-GCM.
 * Returns null if input is empty.
 */
export function encryptSecret(plaintext) {
  if (!plaintext) return null;

  const key = getKeyBuffer();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  const encrypted = Buffer.concat([
    cipher.update(String(plaintext), 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts AES-256-GCM payloads produced by encryptSecret.
 * Returns null if payload is empty.
 */
export function decryptSecret(payload) {
  if (!payload) return null;

  const parts = String(payload).split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted secret format.');
  }

  const [ivHex, tagHex, dataHex] = parts;
  const key = getKeyBuffer();
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(tagHex, 'hex');
  const encrypted = Buffer.from(dataHex, 'hex');

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]);

  return decrypted.toString('utf8');
}
