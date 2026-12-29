import crypto from 'node:crypto';
import env from '../config/env.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const HEX_KEY_REGEX = /^[0-9a-fA-F]{64}$/;

// Kept exclusively in process memory when injected by Electron main process safeStorage
let runtimeMasterKeyHex = null;

/**
 * Injects the decrypted 256-bit hex master key into main-process memory.
 * Used exclusively by the trusted Electron main process after safeStorage decryption.
 */
export function setRuntimeMasterKey(keyHex) {
  const normalized = String(keyHex || '').trim();
  if (!HEX_KEY_REGEX.test(normalized)) {
    throw new Error('Runtime master key must be a 64-character hex string (256-bit).');
  }
  runtimeMasterKeyHex = normalized.toLowerCase();
}

export function clearRuntimeMasterKey() {
  runtimeMasterKeyHex = null;
}

export function hasConfiguredMasterKey() {
  return Boolean(runtimeMasterKeyHex || String(env.encryptionKey || '').trim());
}

function keyBufferFromRaw(rawKey) {
  const normalized = String(rawKey || '').trim();
  if (!normalized) {
    throw new Error(
      'Encryption master key is unavailable. Set a 64-character hex ENCRYPTION_KEY in server/.env for standalone web mode, or launch via the Deploy Studio desktop app.'
    );
  }
  if (HEX_KEY_REGEX.test(normalized)) {
    return Buffer.from(normalized, 'hex');
  }
  // Fallback for user-supplied explicit ENCRYPTION_KEY passphrase in standalone web mode
  return crypto.createHash('sha256').update(normalized).digest();
}

function getKeyBuffer() {
  return keyBufferFromRaw(runtimeMasterKeyHex || env.encryptionKey);
}

/**
 * Encrypts sensitive token strings using AES-256-GCM with a fresh random 96-bit IV.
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
 * Decrypts AES-256-GCM payloads using an explicit candidate key without mutating runtime state.
 */
export function decryptSecretWithKey(payload, rawKey) {
  if (!payload) return null;

  const parts = String(payload).split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted secret format.');
  }

  const [ivHex, tagHex, dataHex] = parts;
  const key = keyBufferFromRaw(rawKey);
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

/**
 * Decrypts AES-256-GCM payloads produced by encryptSecret.
 * Returns null if payload is empty.
 */
export function decryptSecret(payload) {
  if (!payload) return null;
  return decryptSecretWithKey(payload, runtimeMasterKeyHex || env.encryptionKey);
}
