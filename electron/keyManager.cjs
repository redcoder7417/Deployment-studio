const crypto = require('node:crypto');
const fsNode = require('node:fs');
const path = require('node:path');

const ENCRYPTED_KEY_FILENAME = 'device-key.enc';
const LEGACY_KEY_FILENAME = '.device-key';
const KEY_FORMAT_VERSION = 1;
const HEX_KEY_REGEX = /^[0-9a-fA-F]{64}$/;

class KeyStorageError extends Error {
  constructor(message, code = 'KEY_STORAGE_ERROR') {
    super(message);
    this.name = 'KeyStorageError';
    this.code = code;
  }
}

function isValidHexKey(value) {
  return typeof value === 'string' && HEX_KEY_REGEX.test(value.trim());
}

async function isOsEncryptionAvailable(safeStorage) {
  if (!safeStorage) return false;
  if (typeof safeStorage.isAsyncEncryptionAvailable === 'function') {
    return Boolean(await safeStorage.isAsyncEncryptionAvailable());
  }
  if (typeof safeStorage.isEncryptionAvailable === 'function') {
    return Boolean(safeStorage.isEncryptionAvailable());
  }
  return false;
}

async function protectWithSafeStorage(safeStorage, plaintext) {
  if (typeof safeStorage.encryptStringAsync === 'function') {
    return Buffer.from(await safeStorage.encryptStringAsync(plaintext));
  }
  return Buffer.from(safeStorage.encryptString(plaintext));
}

async function unprotectWithSafeStorage(safeStorage, encryptedBuffer) {
  if (typeof safeStorage.decryptStringAsync === 'function') {
    return String(await safeStorage.decryptStringAsync(encryptedBuffer));
  }
  return String(safeStorage.decryptString(encryptedBuffer));
}

function atomicWriteFileSync(fsImpl, targetPath, content) {
  const dir = path.dirname(targetPath);
  fsImpl.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tempPath = `${targetPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  try {
    if (
      typeof fsImpl.openSync === 'function' &&
      typeof fsImpl.writeSync === 'function' &&
      typeof fsImpl.fsyncSync === 'function'
    ) {
      const buf = Buffer.from(content, 'utf8');
      const fd = fsImpl.openSync(tempPath, 'w', 0o600);
      try {
        fsImpl.writeSync(fd, buf, 0, buf.length, 0);
        try {
          fsImpl.fsyncSync(fd);
        } catch (syncErr) {
          if (syncErr?.code !== 'EPERM' && syncErr?.code !== 'EINVAL') {
            throw syncErr;
          }
        }
      } finally {
        fsImpl.closeSync(fd);
      }
    } else {
      fsImpl.writeFileSync(tempPath, content, { encoding: 'utf8', mode: 0o600 });
    }
    fsImpl.renameSync(tempPath, targetPath);
    if (typeof fsImpl.chmodSync === 'function') {
      try {
        fsImpl.chmodSync(targetPath, 0o600);
      } catch {
        // Ignore on Windows filesystems where POSIX chmod is advisory
      }
    }
  } catch (err) {
    try {
      if (fsImpl.existsSync(tempPath)) fsImpl.unlinkSync(tempPath);
    } catch {
      // Ignore temp cleanup failure
    }
    throw err;
  }
}

function secureDeleteFileSync(fsImpl, filePath) {
  if (!fsImpl.existsSync(filePath)) return;
  try {
    const stat = fsImpl.statSync(filePath);
    const len = Math.max(64, Number(stat?.size || 64));
    fsImpl.writeFileSync(filePath, '\0'.repeat(len), { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Proceed to unlink even if overwrite is restricted
  }
  fsImpl.unlinkSync(filePath);
}

async function readAndDecryptEncFile(fsImpl, safeStorage, encPath) {
  let rawJson;
  try {
    rawJson = fsImpl.readFileSync(encPath, 'utf8');
  } catch (err) {
    throw new KeyStorageError(
      `Unable to read encrypted key file (${encPath}): ${err.message}`,
      'CORRUPTED_ENCRYPTED_KEY'
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new KeyStorageError(
      'Encrypted key file (device-key.enc) is corrupted and cannot be parsed. Restore from backup for this Windows user account.',
      'CORRUPTED_ENCRYPTED_KEY'
    );
  }

  if (
    !parsed ||
    parsed.version !== KEY_FORMAT_VERSION ||
    parsed.algorithm !== 'electron-safeStorage' ||
    typeof parsed.ciphertextBase64 !== 'string' ||
    !parsed.ciphertextBase64.trim()
  ) {
    throw new KeyStorageError(
      'Encrypted key file (device-key.enc) has an unsupported or invalid format.',
      'CORRUPTED_ENCRYPTED_KEY'
    );
  }

  const cipherBuf = Buffer.from(parsed.ciphertextBase64, 'base64');
  if (cipherBuf.length === 0) {
    throw new KeyStorageError(
      'Encrypted key file (device-key.enc) contains empty ciphertext.',
      'CORRUPTED_ENCRYPTED_KEY'
    );
  }

  let decrypted;
  try {
    decrypted = (await unprotectWithSafeStorage(safeStorage, cipherBuf)).trim();
  } catch (err) {
    throw new KeyStorageError(
      'Failed to decrypt device-key.enc using Windows DPAPI (Electron safeStorage). Ensure Deploy Studio is launched under the original Windows user account on this machine, or restore your key/backup.',
      'KEY_DECRYPTION_FAILED'
    );
  }

  if (!isValidHexKey(decrypted)) {
    throw new KeyStorageError(
      'Decrypted master key from device-key.enc failed length/format validation (expected 256-bit hex key).',
      'CORRUPTED_ENCRYPTED_KEY'
    );
  }

  return decrypted.toLowerCase();
}

async function writeEncryptedKeyFile(fsImpl, safeStorage, encPath, masterKeyHex) {
  const encryptedBuf = await protectWithSafeStorage(safeStorage, masterKeyHex);
  const payload = JSON.stringify(
    {
      version: KEY_FORMAT_VERSION,
      algorithm: 'electron-safeStorage',
      ciphertextBase64: encryptedBuf.toString('base64'),
    },
    null,
    2
  );
  atomicWriteFileSync(fsImpl, encPath, payload);
}

/**
 * Initializes, loads, or migrates the 256-bit AES master key protected by Electron safeStorage.
 * Returns ONLY { status, keyFilePath } and passes masterKeyHex via return value for in-memory injection.
 * Never logs key material and never silently regenerates keys on decryption failures.
 */
async function initializeDesktopMasterKey({
  dataDir,
  safeStorage,
  fsImpl = fsNode,
  verifyStoredCredentialsFn = null,
  hasExistingEncryptedDataFn = null,
} = {}) {
  if (!dataDir) {
    throw new KeyStorageError('dataDir is required to initialize key storage.', 'INVALID_CONFIG');
  }

  fsImpl.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  const osAvailable = await isOsEncryptionAvailable(safeStorage);
  if (!osAvailable) {
    throw new KeyStorageError(
      'OS-backed encryption (Electron safeStorage / Windows DPAPI) is unavailable. Refusing to fall back to plaintext key storage.',
      'OS_ENCRYPTION_UNAVAILABLE'
    );
  }

  const encPath = path.join(dataDir, ENCRYPTED_KEY_FILENAME);
  const legacyPath = path.join(dataDir, LEGACY_KEY_FILENAME);

  const hasEnc = fsImpl.existsSync(encPath);
  const hasLegacy = fsImpl.existsSync(legacyPath);

  // Case 1: Encrypted key already exists (takes precedence)
  if (hasEnc) {
    const recoveredKey = await readAndDecryptEncFile(fsImpl, safeStorage, encPath);

    // Handle interrupted prior migration where device-key.enc succeeded before .device-key removal
    if (hasLegacy) {
      const legacyRaw = fsImpl.readFileSync(legacyPath, 'utf8').trim();
      if (!isValidHexKey(legacyRaw) || legacyRaw.toLowerCase() !== recoveredKey) {
        throw new KeyStorageError(
          'Found both device-key.enc and a mismatched legacy .device-key. Manual recovery required; neither file was modified.',
          'MIGRATION_CONFLICT'
        );
      }
      if (typeof verifyStoredCredentialsFn === 'function') {
        await verifyStoredCredentialsFn(recoveredKey);
      }
      secureDeleteFileSync(fsImpl, legacyPath);
      return { masterKeyHex: recoveredKey, status: 'migrated', keyFilePath: encPath };
    }

    return { masterKeyHex: recoveredKey, status: 'loaded', keyFilePath: encPath };
  }

  // Case 2: Legacy v1.0.0 plaintext .device-key exists -> migrate cleanly without losing credentials
  if (hasLegacy) {
    let legacyRaw;
    try {
      legacyRaw = fsImpl.readFileSync(legacyPath, 'utf8').trim();
    } catch (err) {
      throw new KeyStorageError(
        `Unable to read legacy .device-key: ${err.message}`,
        'CORRUPTED_LEGACY_KEY'
      );
    }

    if (!isValidHexKey(legacyRaw)) {
      throw new KeyStorageError(
        'Legacy .device-key is corrupted or has an invalid length. Migration aborted to preserve existing credentials.',
        'CORRUPTED_LEGACY_KEY'
      );
    }

    const normalizedLegacy = legacyRaw.toLowerCase();

    if (typeof verifyStoredCredentialsFn === 'function') {
      await verifyStoredCredentialsFn(normalizedLegacy);
    }

    let wroteNewEnc = false;
    try {
      await writeEncryptedKeyFile(fsImpl, safeStorage, encPath, normalizedLegacy);
      wroteNewEnc = true;

      const verifiedRecovered = await readAndDecryptEncFile(fsImpl, safeStorage, encPath);
      if (verifiedRecovered !== normalizedLegacy) {
        throw new KeyStorageError(
          'Migrated key verification mismatch after decrypting device-key.enc.',
          'MIGRATION_VERIFICATION_FAILED'
        );
      }

      if (typeof verifyStoredCredentialsFn === 'function') {
        await verifyStoredCredentialsFn(verifiedRecovered);
      }

      secureDeleteFileSync(fsImpl, legacyPath);
      return { masterKeyHex: verifiedRecovered, status: 'migrated', keyFilePath: encPath };
    } catch (err) {
      // Preserve legacy .device-key and remove partial/unverified device-key.enc
      if (wroteNewEnc && fsImpl.existsSync(encPath)) {
        try {
          fsImpl.unlinkSync(encPath);
        } catch {
          // Ignore cleanup failure
        }
      }
      throw err instanceof KeyStorageError
        ? err
        : new KeyStorageError(
            `Legacy key migration failed safely (original .device-key preserved): ${err.message}`,
            'MIGRATION_FAILED'
          );
    }
  }

  // Case 3: Neither file exists — guard against silent key regeneration when encrypted data already exists
  if (typeof hasExistingEncryptedDataFn === 'function' && (await hasExistingEncryptedDataFn())) {
    throw new KeyStorageError(
      'Encrypted credentials already exist in the workspace database, but device-key.enc is missing. Refusing to generate a new key automatically.',
      'MISSING_KEY_FOR_EXISTING_DATA'
    );
  }

  // Clean first launch: generate 256-bit CSPRNG master key, encrypt with safeStorage, verify round-trip
  const newMasterKey = crypto.randomBytes(32).toString('hex');
  await writeEncryptedKeyFile(fsImpl, safeStorage, encPath, newMasterKey);
  const verifiedNewKey = await readAndDecryptEncFile(fsImpl, safeStorage, encPath);
  if (verifiedNewKey !== newMasterKey) {
    try {
      fsImpl.unlinkSync(encPath);
    } catch {
      // Ignore cleanup failure
    }
    throw new KeyStorageError(
      'Newly generated master key failed round-trip verification.',
      'KEY_VERIFICATION_FAILED'
    );
  }

  return { masterKeyHex: verifiedNewKey, status: 'created', keyFilePath: encPath };
}

module.exports = {
  ENCRYPTED_KEY_FILENAME,
  LEGACY_KEY_FILENAME,
  KEY_FORMAT_VERSION,
  KeyStorageError,
  isValidHexKey,
  initializeDesktopMasterKey,
};
