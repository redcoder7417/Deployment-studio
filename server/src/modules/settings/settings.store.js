import os from 'node:os';
import path from 'node:path';
import env from '../../config/env.js';
import { getDatabase } from '../../config/database.js';
import { decryptSecret, encryptSecret } from '../../services/cryptoService.js';
import { AppError } from '../../utils/AppError.js';

const SETTINGS_KEY = 'workspace_config';

function isSubPath(childPath, parentPath) {
  if (!childPath || !parentPath) return false;
  const resolvedChild = path.resolve(childPath);
  const resolvedParent = path.resolve(parentPath);
  const cmpChild =
    process.platform === 'win32' ? resolvedChild.toLowerCase() : resolvedChild;
  const cmpParent =
    process.platform === 'win32' ? resolvedParent.toLowerCase() : resolvedParent;
  const rel = path.relative(cmpParent, cmpChild);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function getInstallBoundaries() {
  const dirs = new Set();
  if (env.installDir) dirs.add(path.resolve(env.installDir));
  if (process.resourcesPath) dirs.add(path.resolve(process.resourcesPath));
  if (process.env.DEPLOY_STUDIO_DESKTOP === '1' && process.execPath) {
    dirs.add(path.dirname(path.resolve(process.execPath)));
  }
  return Array.from(dirs);
}

export function resolveDefaultArchiveDirectory() {
  if (env.archiveDir) {
    const resolved = path.resolve(env.archiveDir);
    const inInstall = getInstallBoundaries().some((b) => isSubPath(resolved, b));
    if (!inInstall) return resolved;
  }
  // In isolated temp test runs, keep test archives inside the temp test directory
  if (isSubPath(env.dbFilePath, os.tmpdir())) {
    return path.join(path.dirname(path.resolve(env.dbFilePath)), 'archives');
  }
  return path.join(os.homedir(), 'DeployStudio-Archives');
}

export function validateArchiveDirectory(rawDir) {
  const trimmed = String(rawDir || '').trim();
  if (!trimmed) return '';
  if (!path.isAbsolute(trimmed)) {
    throw new AppError(
      'Archive directory must be an absolute filesystem path.',
      400,
      'INVALID_ARCHIVE_DIR'
    );
  }
  const resolved = path.resolve(trimmed);
  for (const installRoot of getInstallBoundaries()) {
    if (isSubPath(resolved, installRoot)) {
      throw new AppError(
        `Archive directory must be outside the Deploy Studio installation folder (${installRoot}).`,
        400,
        'INVALID_ARCHIVE_DIR'
      );
    }
  }
  return resolved;
}

export function resolveEffectiveArchiveDirectory(configuredDir = '') {
  const validated = validateArchiveDirectory(configuredDir);
  return validated || resolveDefaultArchiveDirectory();
}

export function normalizeAiBaseUrl(rawUrl) {
  return String(rawUrl || '').trim().replace(/\/+$/, '');
}

const LOCALHOST_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function validateAiBaseUrl(rawUrl) {
  const normalized = normalizeAiBaseUrl(rawUrl);
  if (!normalized) return '';

  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new AppError('AI Base URL must be a valid URL.', 400, 'INVALID_AI_BASE_URL');
  }

  if (parsed.username || parsed.password) {
    throw new AppError(
      'AI Base URL must not contain embedded credentials.',
      400,
      'INVALID_AI_BASE_URL'
    );
  }

  const isHttps = parsed.protocol === 'https:';
  const isLocalHttp =
    parsed.protocol === 'http:' &&
    LOCALHOST_HOSTNAMES.has(parsed.hostname.toLowerCase());

  if (!isHttps && !isLocalHttp) {
    throw new AppError(
      'AI Base URL must use HTTPS (plain HTTP is only allowed for localhost).',
      400,
      'INVALID_AI_BASE_URL'
    );
  }

  return normalized;
}

const DEFAULT_SETTINGS = {
  defaultApiVersion: env.sfApiVersion || '62.0',
  defaultTestLevel: 'NoTestRun',
  rollbackOnError: true,
  requireValidationBeforeProd: true,
  aiProvider: 'offline', // offline | openai | anthropic | gemini | custom
  aiModel: 'gpt-4o-mini',
  aiBaseUrl: '',
  redactSensitiveMetadata: true,
  archiveDirectory: '',
  hasAiApiKey: false,
  updatedAt: null,
};

function sanitizeSettings(raw) {
  const configuredDir = raw.archiveDirectory || '';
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
    archiveDirectory: configuredDir,
    effectiveArchiveDirectory: resolveEffectiveArchiveDirectory(configuredDir),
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

  const nextProvider =
    patch.aiProvider !== undefined ? String(patch.aiProvider) : existing.aiProvider;
  const rawNextBaseUrl =
    patch.aiBaseUrl !== undefined ? patch.aiBaseUrl : existing.aiBaseUrl;
  const nextBaseUrl = validateAiBaseUrl(rawNextBaseUrl);

  const providerChanged = nextProvider !== (existing.aiProvider || 'offline');
  const baseUrlChanged = nextBaseUrl !== normalizeAiBaseUrl(existing.aiBaseUrl);
  const hasNewKey =
    typeof patch.aiApiKey === 'string' && Boolean(patch.aiApiKey.trim());

  let encryptedAiApiKey = existing.encryptedAiApiKey || null;
  if (patch.clearAiApiKey === true) {
    encryptedAiApiKey = null;
  } else if (hasNewKey) {
    encryptedAiApiKey = encryptSecret(patch.aiApiKey.trim());
  } else if (encryptedAiApiKey && (providerChanged || baseUrlChanged)) {
    throw new AppError(
      'Changing the AI provider or base URL requires re-entering the API key (or clearing the stored key).',
      400,
      'AI_KEY_REENTRY_REQUIRED'
    );
  }

  const rawArchiveDir =
    patch.archiveDirectory !== undefined
      ? patch.archiveDirectory
      : existing.archiveDirectory;
  const nextArchiveDir = validateArchiveDirectory(rawArchiveDir);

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
    aiProvider: nextProvider,
    aiModel:
      patch.aiModel !== undefined
        ? String(patch.aiModel).trim()
        : existing.aiModel,
    aiBaseUrl: nextBaseUrl,
    redactSensitiveMetadata:
      patch.redactSensitiveMetadata !== undefined
        ? Boolean(patch.redactSensitiveMetadata)
        : existing.redactSensitiveMetadata,
    archiveDirectory: nextArchiveDir,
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
