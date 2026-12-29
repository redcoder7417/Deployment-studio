import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

import env from '../src/config/env.js';
import { closeDatabase, getDatabase } from '../src/config/database.js';
import {
  clearRuntimeMasterKey,
  decryptSecret,
  decryptSecretWithKey,
  encryptSecret,
  hasConfiguredMasterKey,
  setRuntimeMasterKey,
} from '../src/services/cryptoService.js';
import {
  createOrganizationRecord,
  findOrganizationByIdRaw,
} from '../src/services/organizationStore.js';
import { updateWorkspaceSettings, getDecryptedAiApiKey } from '../src/modules/settings/settings.store.js';

const require = createRequire(import.meta.url);
const {
  ENCRYPTED_KEY_FILENAME,
  LEGACY_KEY_FILENAME,
  KeyStorageError,
  initializeDesktopMasterKey,
} = require('../../electron/keyManager.cjs');

/**
 * Simulates Windows DPAPI / Electron safeStorage bound to a specific OS user secret.
 * Data encrypted under one user context fails to decrypt under another user context.
 */
function createMockSafeStorage({
  userSecret = 'windows-dpapi-user-a-secret',
  available = true,
  failDecrypt = false,
} = {}) {
  const key = crypto.createHash('sha256').update(userSecret).digest();
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plaintext) => {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([Buffer.from('DPAPI_V1'), iv, tag, ct]);
    },
    decryptString: (buf) => {
      if (failDecrypt) {
        throw new Error('Decryption failed under current OS user context');
      }
      const header = buf.subarray(0, 8).toString('utf8');
      if (header !== 'DPAPI_V1') {
        throw new Error('Invalid DPAPI payload header');
      }
      const iv = buf.subarray(8, 20);
      const tag = buf.subarray(20, 36);
      const ct = buf.subarray(36);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    },
  };
}

async function withTempSecurityDir(fn) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-key-sec-'));
  const origOrgs = env.dataFilePath;
  const origDb = env.dbFilePath;
  const origEnvKey = env.encryptionKey;

  env.dataFilePath = path.join(tempDir, 'organizations.json');
  env.dbFilePath = path.join(tempDir, 'deploy-studio.db');
  env.encryptionKey = '';
  clearRuntimeMasterKey();
  closeDatabase();

  try {
    await fn({ dataDir: tempDir });
  } finally {
    clearRuntimeMasterKey();
    closeDatabase();
    env.dataFilePath = origOrgs;
    env.dbFilePath = origDb;
    env.encryptionKey = origEnvKey;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

test('First desktop launch generates DPAPI-protected device-key.enc and never creates plaintext .device-key', async () => {
  await withTempSecurityDir(async ({ dataDir }) => {
    const safeStorage = createMockSafeStorage();
    const res = await initializeDesktopMasterKey({ dataDir, safeStorage });

    assert.equal(res.status, 'created');
    assert.match(res.masterKeyHex, /^[0-9a-f]{64}$/);

    const encPath = path.join(dataDir, ENCRYPTED_KEY_FILENAME);
    const legacyPath = path.join(dataDir, LEGACY_KEY_FILENAME);

    assert.equal(fs.existsSync(encPath), true);
    assert.equal(fs.existsSync(legacyPath), false);

    // Ensure plaintext master key is NOT present in disk file
    const diskText = fs.readFileSync(encPath, 'utf8');
    assert.equal(diskText.includes(res.masterKeyHex), false);
    const parsed = JSON.parse(diskText);
    assert.equal(parsed.version, 1);
    assert.equal(parsed.algorithm, 'electron-safeStorage');
    assert.ok(parsed.ciphertextBase64);

    // Subsequent launch reuses the exact same decrypted master key
    const res2 = await initializeDesktopMasterKey({ dataDir, safeStorage });
    assert.equal(res2.status, 'loaded');
    assert.equal(res2.masterKeyHex, res.masterKeyHex);
  });
});

test('Unavailable OS safeStorage blocks startup without falling back to plaintext .device-key', async () => {
  await withTempSecurityDir(async ({ dataDir }) => {
    const unavailableStorage = createMockSafeStorage({ available: false });
    await assert.rejects(
      () => initializeDesktopMasterKey({ dataDir, safeStorage: unavailableStorage }),
      (err) => err instanceof KeyStorageError && err.code === 'OS_ENCRYPTION_UNAVAILABLE'
    );

    assert.equal(fs.existsSync(path.join(dataDir, ENCRYPTED_KEY_FILENAME)), false);
    assert.equal(fs.existsSync(path.join(dataDir, LEGACY_KEY_FILENAME)), false);
  });
});

test('Cross-user / corrupted device-key.enc fails securely and NEVER regenerates a new key', async () => {
  await withTempSecurityDir(async ({ dataDir }) => {
    const userAStorage = createMockSafeStorage({ userSecret: 'windows-user-A' });
    const created = await initializeDesktopMasterKey({ dataDir, safeStorage: userAStorage });
    const encPath = path.join(dataDir, ENCRYPTED_KEY_FILENAME);
    const originalContent = fs.readFileSync(encPath, 'utf8');

    // Simulates copying app data directory to Windows User B
    const userBStorage = createMockSafeStorage({ userSecret: 'windows-user-B' });
    await assert.rejects(
      () => initializeDesktopMasterKey({ dataDir, safeStorage: userBStorage }),
      (err) => err instanceof KeyStorageError && err.code === 'KEY_DECRYPTION_FAILED'
    );
    // Original device-key.enc must remain untouched
    assert.equal(fs.readFileSync(encPath, 'utf8'), originalContent);

    // Corrupted JSON must also abort without regenerating
    fs.writeFileSync(encPath, '{corrupt-json', 'utf8');
    await assert.rejects(
      () => initializeDesktopMasterKey({ dataDir, safeStorage: userAStorage }),
      (err) => err instanceof KeyStorageError && err.code === 'CORRUPTED_ENCRYPTED_KEY'
    );
    assert.equal(fs.readFileSync(encPath, 'utf8'), '{corrupt-json');

    // Restore valid file and confirm original key still recovers cleanly
    fs.writeFileSync(encPath, originalContent, 'utf8');
    const reloaded = await initializeDesktopMasterKey({ dataDir, safeStorage: userAStorage });
    assert.equal(reloaded.masterKeyHex, created.masterKeyHex);
  });
});

test('Migrates legacy v1.0.0 .device-key atomically, preserves existing Salesforce org & AI credentials, and removes .device-key', async () => {
  await withTempSecurityDir(async ({ dataDir }) => {
    const legacyKeyHex = crypto.randomBytes(32).toString('hex');
    const legacyPath = path.join(dataDir, LEGACY_KEY_FILENAME);
    const encPath = path.join(dataDir, ENCRYPTED_KEY_FILENAME);
    fs.writeFileSync(legacyPath, legacyKeyHex, 'utf8');

    // Seed v1.0.0 credentials encrypted with the legacy key
    setRuntimeMasterKey(legacyKeyHex);
    const org = await createOrganizationRecord({
      name: 'Legacy Prod',
      alias: 'legacy-prod',
      environmentType: 'Production',
      username: 'admin@legacy.example.com',
      instanceUrl: 'https://legacy.my.salesforce.com',
      connectionMethod: 'OAuth 2.0 Web Flow',
      encryptedAccessToken: encryptSecret('00Dxx0000001!LEGACY_ACCESS_TOKEN'),
      encryptedRefreshToken: encryptSecret('5Aep861LEGACY_REFRESH_TOKEN'),
      encryptedClientSecret: encryptSecret('LEGACY_CLIENT_SECRET'),
    });
    await updateWorkspaceSettings({
      aiProvider: 'gemini',
      aiModel: 'gemini-3.5-flash-lite',
      aiApiKey: 'AIzaSyLEGACY_GEMINI_KEY_VALUE',
    });
    clearRuntimeMasterKey();

    const safeStorage = createMockSafeStorage();
    const migrated = await initializeDesktopMasterKey({
      dataDir,
      safeStorage,
      verifyStoredCredentialsFn: async (candidateKeyHex) => {
        const rawOrg = await findOrganizationByIdRaw(org.id);
        assert.equal(
          decryptSecretWithKey(rawOrg.encryptedAccessToken, candidateKeyHex),
          '00Dxx0000001!LEGACY_ACCESS_TOKEN'
        );
        assert.equal(
          decryptSecretWithKey(rawOrg.encryptedRefreshToken, candidateKeyHex),
          '5Aep861LEGACY_REFRESH_TOKEN'
        );
      },
    });

    assert.equal(migrated.status, 'migrated');
    assert.equal(migrated.masterKeyHex, legacyKeyHex);
    assert.equal(fs.existsSync(encPath), true);
    assert.equal(fs.existsSync(legacyPath), false);

    // Inject migrated key and verify all Salesforce & AI secrets decrypt without re-encryption
    setRuntimeMasterKey(migrated.masterKeyHex);
    const rawOrgAfter = await findOrganizationByIdRaw(org.id);
    assert.equal(decryptSecret(rawOrgAfter.encryptedAccessToken), '00Dxx0000001!LEGACY_ACCESS_TOKEN');
    assert.equal(decryptSecret(rawOrgAfter.encryptedRefreshToken), '5Aep861LEGACY_REFRESH_TOKEN');
    assert.equal(decryptSecret(rawOrgAfter.encryptedClientSecret), 'LEGACY_CLIENT_SECRET');
    assert.equal(await getDecryptedAiApiKey(), 'AIzaSyLEGACY_GEMINI_KEY_VALUE');

    // Simulates desktop app restart: reload from device-key.enc and verify persistence
    clearRuntimeMasterKey();
    const restarted = await initializeDesktopMasterKey({ dataDir, safeStorage });
    assert.equal(restarted.status, 'loaded');
    setRuntimeMasterKey(restarted.masterKeyHex);
    assert.equal(decryptSecret(rawOrgAfter.encryptedAccessToken), '00Dxx0000001!LEGACY_ACCESS_TOKEN');
  });
});

test('Interrupted migration, corrupted legacy key, and missing key for existing data fail or recover safely', async () => {
  await withTempSecurityDir(async ({ dataDir }) => {
    const safeStorage = createMockSafeStorage();
    const legacyKeyHex = crypto.randomBytes(32).toString('hex');
    const legacyPath = path.join(dataDir, LEGACY_KEY_FILENAME);
    const encPath = path.join(dataDir, ENCRYPTED_KEY_FILENAME);

    // 1. Corrupted legacy key preserves .device-key and creates no device-key.enc
    fs.writeFileSync(legacyPath, 'too-short-corrupted', 'utf8');
    await assert.rejects(
      () => initializeDesktopMasterKey({ dataDir, safeStorage }),
      (err) => err instanceof KeyStorageError && err.code === 'CORRUPTED_LEGACY_KEY'
    );
    assert.equal(fs.existsSync(legacyPath), true);
    assert.equal(fs.existsSync(encPath), false);

    // 2. Interrupted migration (both device-key.enc and matching .device-key exist) finishes cleanly
    fs.writeFileSync(legacyPath, legacyKeyHex, 'utf8');
    const encryptedBuf = safeStorage.encryptString(legacyKeyHex);
    fs.writeFileSync(
      encPath,
      JSON.stringify({
        version: 1,
        algorithm: 'electron-safeStorage',
        ciphertextBase64: encryptedBuf.toString('base64'),
      }),
      'utf8'
    );
    const resumed = await initializeDesktopMasterKey({ dataDir, safeStorage });
    assert.equal(resumed.status, 'migrated');
    assert.equal(resumed.masterKeyHex, legacyKeyHex);
    assert.equal(fs.existsSync(legacyPath), false);
    assert.equal(fs.existsSync(encPath), true);

    // 3. Existing encrypted data without ANY key file refuses automatic key generation
    fs.unlinkSync(encPath);
    await assert.rejects(
      () =>
        initializeDesktopMasterKey({
          dataDir,
          safeStorage,
          hasExistingEncryptedDataFn: () => true,
        }),
      (err) => err instanceof KeyStorageError && err.code === 'MISSING_KEY_FOR_EXISTING_DATA'
    );
    assert.equal(fs.existsSync(encPath), false);
  });
});

test('Standalone web cryptoService fails securely without ENCRYPTION_KEY and never creates .device-key', async () => {
  await withTempSecurityDir(async ({ dataDir }) => {
    assert.equal(hasConfiguredMasterKey(), false);
    assert.throws(
      () => encryptSecret('00Dxx!SECRET'),
      /Encryption master key is unavailable/i
    );
    assert.equal(fs.existsSync(path.join(dataDir, '.device-key')), false);
    assert.equal(fs.existsSync(path.join(dataDir, 'device-key.enc')), false);

    // Explicit web ENCRYPTION_KEY works with AES-256-GCM and unique random IVs
    env.encryptionKey = crypto.randomBytes(32).toString('hex');
    assert.equal(hasConfiguredMasterKey(), true);
    const ct1 = encryptSecret('same-secret');
    const ct2 = encryptSecret('same-secret');
    assert.notEqual(ct1, ct2);
    assert.equal(decryptSecret(ct1), 'same-secret');
    assert.equal(decryptSecret(ct2), 'same-secret');
  });
});

test('Electron preload boundary exposes no encryption APIs or master key', () => {
  const preloadSrc = fs.readFileSync(
    path.resolve(process.cwd(), '../electron/preload.cjs'),
    'utf8'
  );
  assert.equal(/encrypt|decrypt|safeStorage|masterKey|device-key/i.test(preloadSrc), false);
});

const {
  isLocalAppOriginUrl,
  isSafeExternalHttpsUrl,
} = require('../../electron/securityUtils.cjs');

test('Phase 2.5: Electron main scopes no-sandbox away from dev/non-win32 runs and restricts openExternal to safe https URLs', () => {
  const mainSrc = fs.readFileSync(
    path.resolve(process.cwd(), '../electron/main.cjs'),
    'utf8'
  );
  // Must not unconditionally disable Chromium sandbox everywhere; must stay gated to packaged win32 or explicit flag
  assert.equal(/if\s*\(\s*process\.platform\s*===\s*'win32'\s*\)\s*\{\s*app\.commandLine\.appendSwitch\('no-sandbox'\)/.test(mainSrc), false);
  assert.equal(/app\.isPackaged\s*&&\s*process\.platform\s*===\s*'win32'/.test(mainSrc), true);
  assert.equal(/sandbox:\s*true/.test(mainSrc), true);

  assert.equal(isSafeExternalHttpsUrl('https://login.salesforce.com/oauth'), true);
  assert.equal(isSafeExternalHttpsUrl('http://example.com'), false);
  assert.equal(isSafeExternalHttpsUrl('file:///C:/Windows/System32/calc.exe'), false);
  assert.equal(isSafeExternalHttpsUrl('javascript:alert(1)'), false);
  assert.equal(isSafeExternalHttpsUrl('ms-msdt:id'), false);
  assert.equal(isSafeExternalHttpsUrl('https://user:pass@example.com'), false);

  assert.equal(isLocalAppOriginUrl('http://localhost:5000/organizations', 5000), true);
  assert.equal(isLocalAppOriginUrl('http://127.0.0.1:5000/', 5000), true);
  assert.equal(isLocalAppOriginUrl('http://localhost.evil.com:5000/', 5000), false);
  assert.equal(isLocalAppOriginUrl('http://localhost:9999/', 5000), false);
});
