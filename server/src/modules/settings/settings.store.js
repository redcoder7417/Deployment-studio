import env from '../../config/env.js';
import { getDatabase } from '../../config/database.js';
import { decryptSecret, encryptSecret } from '../../services/cryptoService.js';

const SETTINGS_KEY = 'workspace_config';

const DEFAULT_SETTINGS = {
  defaultApiVersion: env.sfApiVersion || '62.0',
  defaultTestLevel: 'NoTestRun',
  rollbackOnError: true,
  requireValidationBeforeProd: true,
  aiProvider: 'offline', // offline | openai | anthropic | gemini | custom
  aiModel: 'gpt-4o-mini',
  aiBaseUrl: '',
  redactSensitiveMetadata: true,
  hasAiApiKey: false,
  updatedAt: null,
};

function sanitizeSettings(raw) {
  return {
    defaultApiVersion: raw.defaultApiVersion || DEFAULT_SETTINGS.defaultApiVersion,
    defaultTestLevel: raw.defaultTestLevel || DEFAULT_SETTINGS.defaultTestLevel,
    rollbackOnError:
      raw.rollbackOnError !== undefined ? Boolean(raw.rollbackOnError) : true,
    requireValidationBeforeProd:
      raw.requireValidationBeforeProd !== undefined
        ? Boolean(raw.requireValidationBeforeProd)
        : true,
    aiProvider: raw.aiProvider || 'offline',
    aiModel: raw.aiModel || DEFAULT_SETTINGS.aiModel,
    aiBaseUrl: raw.aiBaseUrl || '',
    redactSensitiveMetadata:
      raw.redactSensitiveMetadata !== undefined
        ? Boolean(raw.redactSensitiveMetadata)
        : true,
    hasAiApiKey: Boolean(raw.encryptedAiApiKey),
    updatedAt: raw.updatedAt || null,
  };
}

export async function getWorkspaceSettingsRaw() {
  const db = getDatabase();
  const row = db
    .prepare('SELECT * FROM workspace_settings WHERE key = ?')
    .get(SETTINGS_KEY);

  if (!row) {
    return { ...DEFAULT_SETTINGS, encryptedAiApiKey: null };
  }

  let parsed = {};
  try {
    parsed = JSON.parse(row.value_json);
  } catch {
    parsed = {};
  }

  return {
    ...DEFAULT_SETTINGS,
    ...parsed,
    updatedAt: row.updated_at,
  };
}

export async function getWorkspaceSettings() {
  const raw = await getWorkspaceSettingsRaw();
  return sanitizeSettings(raw);
}

export async function getDecryptedAiApiKey() {
  const raw = await getWorkspaceSettingsRaw();
  if (!raw.encryptedAiApiKey) return null;
  try {
    return decryptSecret(raw.encryptedAiApiKey);
  } catch {
    return null;
  }
}

export async function updateWorkspaceSettings(patch = {}) {
  const db = getDatabase();
  const existing = await getWorkspaceSettingsRaw();
  const now = new Date().toISOString();

  let encryptedAiApiKey = existing.encryptedAiApiKey || null;
  if (patch.clearAiApiKey === true) {
    encryptedAiApiKey = null;
  } else if (typeof patch.aiApiKey === 'string' && patch.aiApiKey.trim()) {
    encryptedAiApiKey = encryptSecret(patch.aiApiKey.trim());
  }

  const next = {
    defaultApiVersion:
      patch.defaultApiVersion !== undefined
        ? String(patch.defaultApiVersion).trim() || DEFAULT_SETTINGS.defaultApiVersion
        : existing.defaultApiVersion,
    defaultTestLevel:
      patch.defaultTestLevel !== undefined
        ? String(patch.defaultTestLevel)
        : existing.defaultTestLevel,
    rollbackOnError:
      patch.rollbackOnError !== undefined
        ? Boolean(patch.rollbackOnError)
        : existing.rollbackOnError,
    requireValidationBeforeProd:
      patch.requireValidationBeforeProd !== undefined
        ? Boolean(patch.requireValidationBeforeProd)
        : existing.requireValidationBeforeProd,
    aiProvider:
      patch.aiProvider !== undefined
        ? String(patch.aiProvider)
        : existing.aiProvider,
    aiModel:
      patch.aiModel !== undefined
        ? String(patch.aiModel).trim()
        : existing.aiModel,
    aiBaseUrl:
      patch.aiBaseUrl !== undefined
        ? String(patch.aiBaseUrl).trim()
        : existing.aiBaseUrl,
    redactSensitiveMetadata:
      patch.redactSensitiveMetadata !== undefined
        ? Boolean(patch.redactSensitiveMetadata)
        : existing.redactSensitiveMetadata,
    encryptedAiApiKey,
    updatedAt: now,
  };

  db.prepare(
    `INSERT INTO workspace_settings (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  ).run(SETTINGS_KEY, JSON.stringify(next), now);

  return sanitizeSettings(next);
}
